import { hashPassword as hashPasswordNative } from "./lib/passwordHash.js";
import { deleteObject, extractS3Key, resolveS3PointerString } from "./lib/objectStorage.js";
import { and, count, desc, eq, getTableColumns, gte, inArray, lt, or, sql, isNull } from "drizzle-orm";
import { sql as sqlRaw } from 'drizzle-orm/sql';
import jwt from "jsonwebtoken";
import { getJwtSecret } from "./lib/securitySecrets.js";
import { invalidateUserDomainsCache } from "./lib/userDomainsCache.js";
import {
    affectations,
    agents,
    domaines,
    groupMessageReads,
    groupMessages,
    guideHunterAssociations,
    history,
    huntedSpecies,
    hunters,
    hunterAttachments,
    huntingCampaigns,
    huntingGuides,
    huntingReports,
    messages,
    permitRequests,
    permits,
    reforestationFieldData,
    reforestationLocalites,
    reforestationNurseryTypes,
    reforestationPlantsData,
    reforestationProductionData,
    reforestationReports,
    reforestationSpeciesCatalog,
    reforestationSpeciesCategories,
    reforestationSpeciesData,
    superAdmins,
    taxes,
    userDomains,
    users,
    pushSubscriptions,
    type GroupMessage,
    type GroupMessageRead,
    type GroupMessageWithSender,
    type Guardian,
    type GuideHunterAssociation,
    type History,
    type HuntedSpecies,
    type Hunter,
    type HuntingGuide,
    type HuntingReport,
    type InsertGroupMessage,
    type InsertGuardian,
    type InsertHistory,
    type InsertHuntedSpecies,
    type InsertHunter,
    type NewHuntingGuide as InsertHuntingGuide,
    type InsertHuntingReport,
    type InsertMessage,
    type InsertPermit,
    type InsertPermitRequest,
    type InsertReforestationFieldData,
    type InsertReforestationLocalite,
    type InsertReforestationPlantsData,
    type InsertReforestationProductionData,
    type InsertReforestationReport,
    type InsertReforestationSpeciesData,
    type InsertTax,
    type InsertUser,
    type InsertUserDomain,
    type Message,
    type MessageWithSender,
    type Permit,
    type PermitRequest,
    type ReforestationLocalite,
    type ReforestationNurseryType,
    type ReforestationReport,
    type Tax,
    type User,
    type UserDomain,
    type PushSubscription,
    type InsertPushSubscription
} from "../shared/schema.js";
import { db } from "./db.js";
import { getJwtExpiresInSeconds } from "./sessionConfig.js";

  // Type guard pour vérifier si une valeur est un objet Date
  function isDateObject(value: any): value is Date {
    return value instanceof Date;
  }

  // Date du jour au format YYYY-MM-DD
  function todayDateStr(): string {
    return new Date().toISOString().split('T')[0];
  }

  // --- Password hashing helpers (bcrypt natif non bloquant via passwordHash.ts) ---
  async function hashPassword(plain: string): Promise<string> {
    return hashPasswordNative(plain, 10);
  }

  function isBcryptHash(value: string | null | undefined): boolean {
    if (!value) return false;
    // Bcrypt hashes usually start with $2a$, $2b$, or $2y$ and have length ~60
    return (/^\$2[aby]\$/.test(value) && value.length >= 59 && value.length <= 64);
  }

  // Helper pour formater une date en YYYY-MM-DD (compatible colonnes DATE)
  function formatDateForDB(value: string | Date | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    if (isDateObject(value)) {
      return (value as Date).toISOString().split('T')[0];
    }
    if (typeof value === 'string') {
      // Si la chaîne contient une partie temps, ne garder que la date
      if (value.includes('T') || value.includes(' ')) {
        return value.split('T')[0].split(' ')[0];
      }
      return value;
    }
    console.error(`formatDateForDB received unexpected type: ${typeof value} for value:`, value);
    return null;
  }

  // Interface for storage operations
  export interface IStorage {
    // User operations
    getUser(id: number): Promise<User | undefined>;
    getUserByUsername(username: string): Promise<User | undefined>;
    getUserByEmail(email: string): Promise<User | undefined>;
    getUserByMatricule(matricule: string): Promise<User | undefined>;
    findUserByIdentifier(identifier: string): Promise<User | undefined>;
    findUserCandidatesByIdentifier(identifier: string): Promise<User[]>;
    getAllUsers(): Promise<User[]>;
    createUser(user: InsertUser): Promise<User>;
    updateUser(id: number, userData: Partial<InsertUser>): Promise<User | undefined>;
    deleteUser(id: number): Promise<boolean>;
    getUsersByRole(role: string): Promise<User[]>;
    getUsersWithoutHunterProfile(): Promise<User[]>;

    // Hunter operations
    getHunter(id: number): Promise<Hunter | undefined>;
    getHunterByIdNumber(idNumber: string): Promise<Hunter | undefined>;
    getHunterByPhone(phone: string): Promise<Hunter | undefined>;
    getAllHunters(): Promise<Hunter[]>;
    createHunter(hunter: InsertHunter): Promise<Hunter>;
    updateHunter(id: number, hunter: Partial<InsertHunter>): Promise<Hunter | undefined>;
    activateHunterProfile(id: number): Promise<Hunter | undefined>;
    deleteHunter(id: number, force?: boolean): Promise<boolean>;
    isHunterDocumentLocked(hunterId: number, documentType: string): Promise<{ locked: boolean, reason?: string }>;

    // Hunting Guide operations
    getHuntingGuide(id: number): Promise<HuntingGuide | undefined>;
    getHuntingGuideByIdNumber(idNumber: string): Promise<HuntingGuide | undefined>;
    getAllHuntingGuides(): Promise<HuntingGuide[]>;
    getHuntingGuidesByRegion(region: string): Promise<HuntingGuide[]>;
    getHuntingGuidesByZone(zone: string): Promise<HuntingGuide[]>;
    createHuntingGuide(guide: InsertHuntingGuide): Promise<HuntingGuide>;
    updateHuntingGuide(id: number, guide: Partial<InsertHuntingGuide>): Promise<HuntingGuide | undefined>;
    deleteHuntingGuide(id: number): Promise<boolean>;

    // Guide-Hunter Association operations
    getGuideHunterAssociations(guideId: number): Promise<GuideHunterAssociation[]>;
    getGuidesByHunter(hunterId: number): Promise<HuntingGuide[]>;
    associateHunterToGuide(guideId: number, hunterId: number): Promise<GuideHunterAssociation>;
    removeHunterAssociation(guideId: number, hunterId: number): Promise<boolean>;

    // Permit operations
    getPermit(id: number): Promise<Permit | undefined>;
    getPermitByNumber(permitNumber: string): Promise<Permit | undefined>;
    getPermitsByHunterId(hunterId: number): Promise<Permit[]>;
    getAllPermits(): Promise<PermitWithHunterInfo[]>;
    getActivePermitsByHunterId(hunterId: number): Promise<Permit[]>;
    getExpiredPermitsByHunterId(hunterId: number): Promise<Permit[]>;
    createPermit(permit: InsertPermit): Promise<Permit>;
    updatePermit(id: number, permit: Partial<InsertPermit>): Promise<Permit | undefined>;
    renewPermit(id: number, expiryDate: Date): Promise<Permit | undefined>;
    suspendPermit(id: number): Promise<Permit | undefined>;
    deletePermit(id: number): Promise<boolean>;

    // Tax operations
    getTax(id: number): Promise<Tax | undefined>;
    getTaxesByHunterId(hunterId: number): Promise<Tax[]>;
    getTaxesByPermitId(permitId: number): Promise<Tax[]>;
    getAllTaxes(): Promise<Tax[]>;
    createTax(tax: InsertTax): Promise<Tax>;
    updateTax(id: number, tax: Partial<InsertTax>): Promise<Tax | undefined>;

    // Permit request operations
    getPermitRequest(id: number): Promise<PermitRequest | undefined>;
    getPermitRequestsByUserId(userId: number): Promise<PermitRequest[]>;
    getPermitRequestsByHunterId(hunterId: number): Promise<PermitRequest[]>;
    getAllPermitRequests(): Promise<PermitRequest[]>;
    getPendingPermitRequests(): Promise<PermitRequest[]>;
    createPermitRequest(permitRequest: InsertPermitRequest): Promise<PermitRequest>;
    updatePermitRequest(id: number, permitRequest: Partial<InsertPermitRequest>): Promise<PermitRequest | undefined>;
    approvePermitRequest(id: number, notes?: string): Promise<PermitRequest | undefined>;
    rejectPermitRequest(id: number, notes?: string): Promise<PermitRequest | undefined>;
    deletePermitRequest(id: number): Promise<boolean>;

    // Hunting report operations
    getHuntingReport(id: number): Promise<HuntingReport | undefined>;
    getHuntingReportsByUserId(userId: number): Promise<HuntingReport[]>;
    getHuntingReportsByHunterId(hunterId: number): Promise<HuntingReport[]>;
    getHuntingReportsByPermitId(permitId: number): Promise<HuntingReport[]>;
    getAllHuntingReports(): Promise<HuntingReport[]>;
    createHuntingReport(huntingReport: InsertHuntingReport): Promise<HuntingReport>;
    updateHuntingReport(id: number, huntingReport: Partial<InsertHuntingReport>): Promise<HuntingReport | undefined>;
    deleteHuntingReport(id: number): Promise<boolean>;

    // Hunted species operations
    getHuntedSpecies(id: number): Promise<HuntedSpecies | undefined>;
    getHuntedSpeciesByReportId(reportId: number): Promise<HuntedSpecies[]>;
    getAllHuntedSpecies(): Promise<HuntedSpecies[]>;
    createHuntedSpecies(huntedSpecies: InsertHuntedSpecies): Promise<HuntedSpecies>;
    updateHuntedSpecies(id: number, huntedSpecies: Partial<InsertHuntedSpecies>): Promise<HuntedSpecies | undefined>;
    deleteHuntedSpecies(id: number): Promise<boolean>;

    // Weapon operations
    getWeaponTypes(): Promise<{ id: number; name: string }[]>;
    getWeaponBrands(): Promise<string[]>;
    getWeaponCalibers(): Promise<string[]>;

    // History operations
    getHistory(id: number): Promise<History | undefined>;
    getHistoryByEntityId(entityId: number, entityType: string): Promise<History[]>;
    getAllHistory(): Promise<History[]>;
    createHistory(history: InsertHistory): Promise<History>;
    clearHistory(): Promise<void>;
    clearRevenues(): Promise<void>;

    // Settings operations
    getHuntingCampaignSettings(): Promise<{
      startDate: string;
      endDate: string;
      year: string;
      isActive?: boolean;
    } | undefined>;

    saveHuntingCampaignSettings(settings: {
      startDate: string;
      endDate: string;
      year: string;
      isActive?: boolean;
    }): Promise<{
      startDate: string;
      endDate: string;
      year: string;
      isActive?: boolean;
    }>;

    // Stats operations
    getStats(): Promise<{
      hunterCount: number;
      activePermitCount: number;
      expiredPermitCount: number;
      taxCount: number;
      revenue: number;
    }>;

    // Graphique statistics
    getPermitsByMonth(): Promise<{
      month: string;
      count: number;
    }[]>;

    getRevenueByType(): Promise<{
      name: string;
      value: number;
    }[]>;

    getTaxDistribution(): Promise<{
      name: string;
      count: number;
      amount: number;
    }[]>;

    // Méthodes pour l'ID sequencing (numérotation sans sauts)
    getNextAvailableId(table: string): Promise<number>;
    resequenceIds(table: string): Promise<void>;

    // Méthodes pour les messages
    getMessage(id: number): Promise<Message | undefined>;
    getMessageWithSender(id: number): Promise<MessageWithSender | undefined>;
    getMessagesBySender(senderId: number, domaineId?: number | null, pagination?: { limit?: number | null; offset?: number }): Promise<Message[]>;
    getMessagesByRecipient(recipientId: number, domaineId?: number | null, pagination?: { limit?: number | null; offset?: number }): Promise<Message[]>;
    getMessagesByParent(parentMessageId: number): Promise<Message[]>;
    getMessagesByParentIds(parentMessageIds: number[]): Promise<Message[]>;
    getMessageThreads(userId: number): Promise<MessageWithSender[]>;
    getMessageThread(parentMessageId: number): Promise<MessageWithSender[]>;
    createMessage(data: InsertMessage): Promise<Message>;
    addMessageRecipients(messageId: number, recipientIds: number[]): Promise<Message[]>;
    markMessageAsRead(id: number): Promise<Message | undefined>;
    markMessageAsDeleted(id: number, bySender: boolean): Promise<Message | undefined>;
    markMessageDeletedBySender(id: number, userId: number): Promise<Message | undefined>;
    markMessageDeletedForRecipient(id: number, userId: number): Promise<Message | undefined>;
    deleteMessage(id: number): Promise<boolean>;
    countUnreadMessages(userId: number, domaineId?: number | null): Promise<{ individual: number; group: number }>;

    // Méthodes pour les messages groupés
    getGroupMessage(id: number): Promise<GroupMessage | undefined>;
    getGroupMessageWithSender(id: number): Promise<GroupMessageWithSender | undefined>;
    getGroupMessagesByRole(role: string, region?: string): Promise<GroupMessageWithSender[]>;
    getGroupMessagesByUser(userId: number, domaineId?: number | null): Promise<GroupMessageWithSender[]>;
    getGroupMessagesBySender(senderId: number, domaineId?: number | null): Promise<GroupMessage[]>;
    getGroupReadsWithUsers(messageId: number): Promise<any[]>;
    getGroupReadsWithUsersByMessageIds(messageIds: number[]): Promise<any[]>;
    createGroupMessage(message: InsertGroupMessage): Promise<GroupMessage>;
    markGroupMessageAsRead(messageId: number, userId: number): Promise<GroupMessageRead>;
    markGroupMessageAsDeleted(messageId: number, userId: number): Promise<GroupMessageRead>;

    // Méthodes utilitaires pour les utilisateurs
    getUsersByIds(ids: number[]): Promise<User[]>;

    // Méthodes pour les domaines
    getUserDomains(userId: number): Promise<number[]>;
    getUserDomainsByUserId(userId: number, opts?: { skipSuperAdminCheck?: boolean }): Promise<UserDomain[]>;
    getUserDomainById(id: number): Promise<UserDomain | undefined>;
    createUserDomain(data: InsertUserDomain): Promise<UserDomain>;
    updateUserDomain(id: number, data: Partial<InsertUserDomain>): Promise<UserDomain | undefined>;
    deleteUserDomain(id: number): Promise<boolean>;
    isSuperAdmin(userId: number): Promise<boolean>;
    getSuperAdminUserIds(): Promise<number[]>;
    getAllDomains(): Promise<(typeof domaines.$inferSelect)[]>;

    // Reforestation (CNR) methods
    getPepinieresForMap(): Promise<any[]>;
    getReforestationZonesForMap(): Promise<any[]>;
    getRegionalReforestationStats(region?: string): Promise<any>;
    getMySectorAgentsByDomain(region: string, domain: string): Promise<User[]>;
    getReforestationActivities(region?: string): Promise<any[]>;
    checkReforestationReportExists(userId: number, period: string): Promise<boolean>;
    createReforestationReport(report: InsertReforestationReport, production: InsertReforestationProductionData[], plants: InsertReforestationPlantsData[], species: InsertReforestationSpeciesData[], field: InsertReforestationFieldData[]): Promise<ReforestationReport>;
    getReforestationReports(filters: any): Promise<ReforestationReport[]>;
    getConsolidatedNationalReforestationData(period: string): Promise<any>;
    getConsolidatedReforestationData(region: string, period: string): Promise<any>;
    getReforestationReportById(id: number): Promise<any>;
    updateReforestationReportStatus(id: number, status: string): Promise<ReforestationReport | undefined>;
    deleteReforestationReport(id: number): Promise<boolean>;
    getLastReforestationReport(location: { region: string; departement?: string; arrondissement?: string; commune?: string }): Promise<ReforestationReport | undefined>;
    getReforestationLocalites(departement: string): Promise<ReforestationLocalite[]>;
    addReforestationLocalite(data: InsertReforestationLocalite): Promise<ReforestationLocalite>;
    softDeleteReforestationLocalite(id: number, userId: number): Promise<boolean>;
    getCatalogSpecies(): Promise<any[]>;
    addCatalogSpecies(name: string, category: string): Promise<any>;
    bulkAddCatalogSpecies(items: any[]): Promise<number>;
    deleteCatalogSpecies(id: number): Promise<boolean>;
    getCatalogCategories(): Promise<any[]>;
    addCatalogCategory(name: string): Promise<any>;
    updateCatalogCategory(id: number, name: string): Promise<any>;
    deleteCatalogCategory(id: number): Promise<boolean>;
    getNurseryTypes(): Promise<ReforestationNurseryType[]>;
    addNurseryType(label: string, departement: string): Promise<ReforestationNurseryType>;
    updateNurseryType(id: number, label: string, departement: string): Promise<ReforestationNurseryType | undefined>;
    deleteNurseryType(id: number): Promise<boolean>;

    // Push Notification operations
    getPushSubscriptionsByUserId(userId: number): Promise<PushSubscription[]>;
    getPushSubscriptionByEndpoint(endpoint: string): Promise<PushSubscription | undefined>;
    createPushSubscription(data: InsertPushSubscription): Promise<PushSubscription>;
    deletePushSubscription(endpoint: string): Promise<boolean>;
  }

  // Définition du type pour le retour de getAllPermits avec les infos du chasseur
  export interface PermitWithHunterInfo extends Permit {
    hunterFirstName?: string | null;
    hunterLastName?: string | null;
  }

  // Implementation using database
  export class DatabaseStorage implements IStorage {
    // Auth token generation (sessions persistantes 365 jours pour APK et Desktop Electron ; durée dynamique pour Web)
    generateAuthToken(payload: { id: number; role: string; region?: string; isSuperAdmin?: boolean; hunterId?: number; guideId?: number; publicId?: string | null; sid?: string; client_type?: string }): string {
      const secret = getJwtSecret();
      const isPersistentClient =
        payload?.client_type === 'APK' || payload?.client_type === 'DESKTOP';
      const expiresIn = isPersistentClient
        ? 365 * 24 * 60 * 60
        : getJwtExpiresInSeconds();
      return jwt.sign(payload, secret, { expiresIn });
    }

    // User operations
    async getUser(id: number): Promise<User | undefined> {
      const result = await db.select().from(users).where(eq(users.id, id));
      return result[0];
    }

    async getUserByUsername(username: string): Promise<User | undefined> {
      try {
        // Sélection complète pour éviter le chemin custom-select qui provoque une erreur Drizzle
        const result = await db
          .select()
          .from(users)
          .where(sql`lower(${users.username}) = lower(${username})`);
        return result[0];
      } catch (err) {
        console.error('[storage.getUserByUsername] select() failed, falling back to explicit columns', err);
        try {
          // Diagnostic sur le schéma importé
          const colKeys = users && (users as any)._ && (users as any)._.columns
            ? Object.keys((users as any)._.columns)
            : [];
          console.error('[storage.getUserByUsername] users columns detected:', colKeys);

          // Fallback en sélectionnant les colonnes explicitement
          const cols = getTableColumns(users);
          const result = await db
            .select(cols)
            .from(users)
            .where(sql`lower(${users.username}) = lower(${username})`);
          return result[0] as unknown as User | undefined;
        } catch (err2) {
          console.error('[storage.getUserByUsername] fallback select(getTableColumns) also failed', err2);
          throw err2;
        }
      }
    }

    async getUserByHunterId(hunterId: number): Promise<User | undefined> {
      const result = await db.select().from(users).where(eq(users.hunterId, hunterId));
      return result[0];
    }

    async getUserByEmail(email: string): Promise<User | undefined> {
      try {
        const result = await db.select().from(users).where(sql`lower(${users.email}) = lower(${email})`);
        return result[0];
      } catch (err) {
        console.error('[storage.getUserByEmail] select() failed, falling back to explicit columns', err);
        try {
          const cols = getTableColumns(users);
          const result = await db
            .select(cols)
            .from(users)
            .where(sql`lower(${users.email}) = lower(${email})`);
          return result[0] as unknown as User | undefined;
        } catch (err2) {
          console.error('[storage.getUserByEmail] fallback select(getTableColumns) also failed', err2);
          throw err2;
        }
      }
    }

    async getAllUsers(): Promise<User[]> {
      try {
        console.log("Récupération de tous les utilisateurs");
        const results = await db.select().from(users);
        console.log(`${results.length} utilisateurs récupérés`);
        return results;
      } catch (error) {
        console.error("Erreur lors de la récupération de tous les utilisateurs:", error);
        return [];
      }
    }

    async createUser(insertUser: InsertUser): Promise<User> {
      // Copier les valeurs et mapper 'zone' -> 'departement' si accidentellement fourni
      const values: any = { ...insertUser } as any;
      if (values.zone && !values.departement) {
        values.departement = values.zone;
      }
      delete values.zone; // s'assurer qu'on n'insère jamais 'zone' dans users

      // Hacher le mot de passe si nécessaire
      if (values.password && !isBcryptHash(values.password as any)) {
        values.password = await hashPassword(values.password as any) as any;
      }

      // Ne conserver que les colonnes existantes de la table users
      let userColumns: string[];
      try {
        const cols = getTableColumns(users);
        userColumns = Object.keys(cols);
      } catch (err) {
        console.warn('[storage.createUser] getTableColumns failed, using fallback columns list', err);
        // Fallback avec les colonnes connues du schéma
        userColumns = [
          'id', 'username', 'password', 'email', 'firstName', 'lastName',
          'phone', 'matricule', 'serviceLocation', 'region', 'departement',
          'agentLat', 'agentLon', 'role', 'hunterId', 'isActive', 'isSuspended',
          'createdAt', 'lastLogin', 'updatedAt'
        ];
      }

      const insertData: any = {};
      for (const key of userColumns) {
        if (values[key] !== undefined) insertData[key] = values[key];
      }

      const result = await db.insert(users).values(insertData).returning();

      // Auto-créer un agent si le rôle correspond à un agent
      if (result[0]) {
        const createdUser = result[0];
        const agentRoles = ['agent', 'sub-agent'];
        if (agentRoles.includes(createdUser.role)) {
          try {
            const matriculeSol = String(createdUser.matricule || createdUser.username || `SOL_${createdUser.id}`).trim();
            await db.insert(agents).values({
              userId: createdUser.id,
              matriculeSol: matriculeSol,
              nom: createdUser.lastName || null,
              prenom: createdUser.firstName || null,
              contact: {
                telephone: createdUser.phone || null,
                email: createdUser.email || null,
              },
            } as any).onConflictDoNothing();
          } catch (err) {
            console.error(`[storage.createUser] Error auto-creating agent:`, err);
          }
        }
      }

      return result[0];
    }

    async updateUser(id: number, data: Partial<InsertUser>): Promise<User | undefined> {
      const { password, ...restOfData } = data as any;
      const updateData: Partial<InsertUser> = { ...restOfData };


      if (password) {
        if (isBcryptHash(password)) {
          updateData.password = password;
        } else {
          updateData.password = await hashPassword(password);
        }
      }

      const allowedUpdates: Partial<InsertUser> = {};
      const nonUserUpdatableFields: Array<keyof InsertUser> = [
        'username', // souvent non modifié; ajustez si vous souhaitez l'autoriser
      ];

      try {
        // Préférence: introspection sûre via getTableColumns(users)
        const cols = getTableColumns(users);
        const userSchemaKeys = Object.keys(cols) as Array<keyof InsertUser>;
        for (const key of userSchemaKeys) {
          if ((updateData as any)[key] !== undefined && !nonUserUpdatableFields.includes(key)) {
            (allowedUpdates as any)[key] = (updateData as any)[key];
          }
        }
      } catch (e) {
        // Fallback: si introspection échoue, filtrer minimalement en excluant les champs interdits
        console.warn('[storage.updateUser] getTableColumns fallback due to schema introspection error:', e);
        for (const key of Object.keys(updateData) as Array<keyof InsertUser>) {
          if (!nonUserUpdatableFields.includes(key) && (updateData as any)[key] !== undefined) {
            (allowedUpdates as any)[key] = (updateData as any)[key];
          }
        }
      }

      const result = await db
        .update(users)
        .set(allowedUpdates as any)
        .where(eq(users.id, id))
        .returning();

      // Mettre à jour / Synchroniser / Créer le profil agent
      if (result[0]) {
        const updatedUser = result[0];
        const agentRoles = ['agent', 'sub-agent'];
        if (agentRoles.includes(updatedUser.role)) {
          try {
            const matriculeSol = String(updatedUser.matricule || updatedUser.username || `SOL_${updatedUser.id}`).trim();
            await db.insert(agents).values({
              userId: updatedUser.id,
              matriculeSol: matriculeSol,
              nom: updatedUser.lastName || null,
              prenom: updatedUser.firstName || null,
              contact: {
                telephone: updatedUser.phone || null,
                email: updatedUser.email || null,
              },
            } as any).onConflictDoUpdate({
              target: agents.userId,
              set: {
                nom: updatedUser.lastName || null,
                prenom: updatedUser.firstName || null,
                contact: {
                  telephone: updatedUser.phone || null,
                  email: updatedUser.email || null,
                },
              },
            });
          } catch (err) {
            console.error(`[storage.updateUser] Error syncing/upserting agent:`, err);
          }
        } else {
          // Si le rôle a changé pour un non-agent, nettoyer le profil de l'agent et ses affectations
          try {
            const agentRows = await db.select().from(agents).where(eq(agents.userId, updatedUser.id));
            if (agentRows.length > 0) {
              const agentId = agentRows[0].idAgent;
              await db.delete(affectations).where(eq(affectations.agentId, agentId));
              await db.delete(agents).where(eq(agents.idAgent, agentId));
            }
          } catch (err) {
            console.error(`[storage.updateUser] Error removing agent profile on role change:`, err);
          }
        }
      }

      return result[0];
    }

    async assignHunterToUser(userId: number, hunterId: number): Promise<User | null> {
      try {
        const result = await db
          .update(users)
          .set({ hunterId: hunterId })
          .where(eq(users.id, userId))
          .returning();

        if (result.length > 0) {
          console.log(`Successfully assigned hunter ${hunterId} to user ${userId}`);
          
          // Enregistrer l'utilisateur dans le domaine CHASSE (id = 1) si ce n'est pas déjà fait
          try {
            await db.execute(sql`
              INSERT INTO user_domains (user_id, domain, domaine_id, role, active, created_at)
              SELECT ${userId}, 'CHASSE', 1, 'hunter', TRUE, NOW()
              WHERE NOT EXISTS (
                SELECT 1 FROM user_domains WHERE user_id = ${userId} AND domain = 'CHASSE'
              )
            `);
            invalidateUserDomainsCache(userId);
            console.log(`Successfully ensured user ${userId} is assigned to CHASSE domain`);
          } catch (domainErr) {
            console.error(`Error ensuring user ${userId} domain assignment during hunter mapping:`, domainErr);
          }

          return result[0];
        }
        console.warn(`User ${userId} not found or no update occurred when assigning hunter ${hunterId}`);
        return null;
      } catch (error) {
        console.error(`Error assigning hunter ${hunterId} to user ${userId}:`, error);
        throw new Error("Failed to assign hunter to user");
      }
    }

    async getUserByMatricule(matricule: string): Promise<User | undefined> {
      const normalized = String(matricule || '').trim();
      if (!normalized) return undefined;
      try {
        const upper = normalized.toUpperCase();
        const upperNoSpaces = upper.replace(/\s+/g, '');

        // 1) users.matricule direct
        const primary = await db
          .select()
          .from(users)
          .where(or(eq(users.matricule, upper), eq(users.matricule, normalized)))
          .limit(1);
        if (primary[0]) return primary[0];

        // 2) users.matricule normalized (ignore spaces)
        if (upperNoSpaces) {
          const byUserMatriculeNormalized = await db.execute(sqlRaw`
            SELECT *
            FROM users
            WHERE replace(upper(coalesce(matricule, '')), ' ', '') = ${upperNoSpaces}
            LIMIT 1;
          `);
          const row = Array.isArray(byUserMatriculeNormalized) ? (byUserMatriculeNormalized as any[])[0] : undefined;
          if (row) return row as unknown as User;
        }

        // 3) agents.matricule_sol -> users
        if (upperNoSpaces) {
          const agentRows = await db.execute(sqlRaw`
            SELECT user_id
            FROM agents
            WHERE replace(upper(coalesce(matricule_sol, '')), ' ', '') = ${upperNoSpaces}
            LIMIT 1;
          `);
          const agentRow = Array.isArray(agentRows) ? (agentRows as any[])[0] : undefined;
          const userId = agentRow?.user_id;
          if (userId) {
            const byId = await this.getUser(Number(userId));
            if (byId) return byId;
          }
        }

        return undefined;
      } catch (err) {
        console.error('[storage.getUserByMatricule] query failed', err);
        return undefined;
      }
    }

    async findUserCandidatesByIdentifier(identifier: string): Promise<User[]> {
      const value = String(identifier || '').trim();
      if (!value) return [];

      const candidates: User[] = [];
      const seenIds = new Set<number>();
      const pushCandidate = (u: User | undefined | null) => {
        if (!u || !Number.isFinite(Number((u as any).id))) return;
        const uid = Number((u as any).id);
        if (seenIds.has(uid)) return;
        seenIds.add(uid);
        candidates.push(u);
      };

      const isPhoneLike = /^[\s+\-.()\/\u00a0\u202f]*\d[\d\s+\-.()\/\u00a0\u202f]{5,}$/.test(value);

      // Générer les variantes normalisées d'un numéro de téléphone (avec/sans indicatif, espaces, tirets, points, parenthèses)
      const buildPhoneSearchVariants = (rawPhone: string): { exactDigits: string[]; tail9: string | null } => {
        const digits = rawPhone.replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 15) {
          return { exactDigits: [], tail9: null };
        }
        const variants = new Set<string>();
        variants.add(digits);
        const without00 = digits.startsWith('00') && digits.length >= 9 ? digits.slice(2) : digits;
        variants.add(without00);

        // Sénégal (+221) : 9 chiffres locaux (ex. 77 123 45 67 <-> 221771234567 <-> 00221771234567)
        if (without00.startsWith('221') && without00.length === 12) {
          const local9 = without00.slice(3);
          variants.add(local9);
          variants.add(`00${without00}`);
        } else if (without00.length === 9 && /^[378]\d{8}$/.test(without00)) {
          variants.add(`221${without00}`);
          variants.add(`00221${without00}`);
        }

        // Préfixe national 0 (ex. 0612345678 <-> 612345678)
        if (without00.startsWith('0') && without00.length >= 9 && without00.length <= 11) {
          variants.add(without00.slice(1));
        }

        // Queue locale sur 9 chiffres pour correspondance souple avec/sans indicatif international
        const tail9 = without00.length >= 9 ? without00.slice(-9) : null;
        if (tail9 && /^[1-9]\d{8}$/.test(tail9)) {
          variants.add(tail9);
        }

        return { exactDigits: Array.from(variants), tail9 };
      };

      const phoneSearch = isPhoneLike ? buildPhoneSearchVariants(value) : { exactDigits: [], tail9: null };
      const hasPhoneVariants = phoneSearch.exactDigits.length > 0;

      // 1. Exact username first (fast-path: pour les identifiants non-téléphone, username est unique -> retour immédiat)
      const exactUser = await this.getUserByUsername(value);
      pushCandidate(exactUser);
      if (exactUser && !isPhoneLike) {
        return candidates;
      }

      // 2. Email address (unique -> retour immédiat si trouvé)
      if (value.includes('@')) {
        const emailUser = await this.getUserByEmail(value);
        pushCandidate(emailUser);
        if (emailUser) {
          return candidates;
        }
      }

      // 3-7. Lookups secondaires en parallèle tout en conservant strictement l'ordre de priorité
      const phoneNorm = isPhoneLike ? value.replace(/[\s\-\.\(\)\/\u00a0\u202f]/g, '') : '';
      const isPureDigits = /^\d+$/.test(value);
      const numericId = isPureDigits ? Number(value) : NaN;
      const validNumericId =
        isPureDigits && Number.isSafeInteger(numericId) && numericId > 0 && numericId <= 2147483647
          ? numericId
          : null;

      const [
        normUsernameUser,
        matriculeUser,
        hunterByIdNum,
        guideUsers,
        phoneUsers,
        numericIdUser,
      ] = await Promise.all([
        isPhoneLike && phoneNorm && phoneNorm !== value
          ? this.getUserByUsername(phoneNorm)
          : Promise.resolve(undefined),
        this.getUserByMatricule(value),
        this.getHunterByIdNumber(value).then((h) =>
          (h as any)?.id ? this.getUserByHunterId((h as any).id) : undefined
        ),
        (async () => {
          const found: User[] = [];
          try {
            const guideRes = await db.execute(sqlRaw`
              SELECT u.id FROM hunting_guides hg
              INNER JOIN users u ON hg.user_id = u.id
              WHERE hg.id_number = ${value}
              LIMIT 5
            `);
            if (Array.isArray(guideRes)) {
              for (const row of guideRes as any[]) {
                if (row?.id) {
                  const u = await this.getUser(Number(row.id));
                  if (u) found.push(u);
                }
              }
            }
          } catch (err) {
            console.warn('[storage.findUserCandidatesByIdentifier] guide lookup failed, continuing', err);
          }
          return found;
        })(),
        (async () => {
          if (!hasPhoneVariants) return [] as User[];
          const found: User[] = [];
          const foundIds = new Set<number>();
          const addUserById = async (uid: number) => {
            if (!Number.isFinite(uid) || uid <= 0 || foundIds.has(uid)) return;
            foundIds.add(uid);
            const u = await this.getUser(uid);
            if (u) found.push(u);
          };

          const inListSql = sqlRaw.join(
            phoneSearch.exactDigits.map((d) => sqlRaw`${d}`),
            sqlRaw`, `
          );
          const tail9 = phoneSearch.tail9;

          // 1) Table users (phone ou username normalisés en chiffres, avec ou sans indicatif)
          try {
            const userPhoneRes = await db.execute(sqlRaw`
              SELECT id,
                CASE
                  WHEN regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') IN (${inListSql})
                    OR regexp_replace(coalesce(username, ''), '[^0-9]', '', 'g') IN (${inListSql})
                  THEN 0 ELSE 1
                END AS match_rank
              FROM users
              WHERE is_active IS NOT FALSE
                AND (
                  regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') IN (${inListSql})
                  OR regexp_replace(coalesce(username, ''), '[^0-9]', '', 'g') IN (${inListSql})
                  ${tail9
                    ? sqlRaw`OR (
                        length(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')) BETWEEN 9 AND 15
                        AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ${tail9}
                      )
                      OR (
                        length(regexp_replace(coalesce(username, ''), '[^0-9]', '', 'g')) BETWEEN 9 AND 15
                        AND right(regexp_replace(coalesce(username, ''), '[^0-9]', '', 'g'), 9) = ${tail9}
                      )`
                    : sqlRaw``}
                )
              ORDER BY match_rank ASC, CASE WHEN role = 'hunter' THEN 0 ELSE 1 END, id ASC
              LIMIT 10
            `);
            if (Array.isArray(userPhoneRes)) {
              for (const row of userPhoneRes as any[]) {
                if (row?.id) await addUserById(Number(row.id));
              }
            }
          } catch (err) {
            console.warn('[storage.findUserCandidatesByIdentifier] users phone lookup failed, continuing', err);
          }

          // 2) Table hunters (phone normalisé -> compte utilisateur lié)
          try {
            const hunterPhoneRes = await db.execute(sqlRaw`
              SELECT u.id
              FROM hunters h
              INNER JOIN users u ON u.hunter_id = h.id
              WHERE u.is_active IS NOT FALSE
                AND (
                  regexp_replace(coalesce(h.phone, ''), '[^0-9]', '', 'g') IN (${inListSql})
                  ${tail9
                    ? sqlRaw`OR (
                        length(regexp_replace(coalesce(h.phone, ''), '[^0-9]', '', 'g')) BETWEEN 9 AND 15
                        AND right(regexp_replace(coalesce(h.phone, ''), '[^0-9]', '', 'g'), 9) = ${tail9}
                      )`
                    : sqlRaw``}
                )
              LIMIT 10
            `);
            if (Array.isArray(hunterPhoneRes)) {
              for (const row of hunterPhoneRes as any[]) {
                if (row?.id) await addUserById(Number(row.id));
              }
            }
          } catch (err) {
            console.warn('[storage.findUserCandidatesByIdentifier] hunters phone lookup failed, continuing', err);
          }

          // 3) Table hunting_guides (phone normalisé -> compte utilisateur lié)
          try {
            const guidePhoneRes = await db.execute(sqlRaw`
              SELECT u.id
              FROM hunting_guides hg
              INNER JOIN users u ON u.id = hg.user_id
              WHERE u.is_active IS NOT FALSE
                AND (
                  regexp_replace(coalesce(hg.phone, ''), '[^0-9]', '', 'g') IN (${inListSql})
                  ${tail9
                    ? sqlRaw`OR (
                        length(regexp_replace(coalesce(hg.phone, ''), '[^0-9]', '', 'g')) BETWEEN 9 AND 15
                        AND right(regexp_replace(coalesce(hg.phone, ''), '[^0-9]', '', 'g'), 9) = ${tail9}
                      )`
                    : sqlRaw``}
                )
              LIMIT 10
            `);
            if (Array.isArray(guidePhoneRes)) {
              for (const row of guidePhoneRes as any[]) {
                if (row?.id) await addUserById(Number(row.id));
              }
            }
          } catch (err) {
            console.warn('[storage.findUserCandidatesByIdentifier] guides phone lookup failed, continuing', err);
          }

          return found;
        })(),
        validNumericId !== null ? this.getUser(validNumericId) : Promise.resolve(undefined),
      ]);

      pushCandidate(normUsernameUser);
      pushCandidate(matriculeUser);
      pushCandidate(hunterByIdNum);
      for (const u of guideUsers) pushCandidate(u);
      for (const u of phoneUsers) pushCandidate(u);
      pushCandidate(numericIdUser);

      return candidates;
    }

    async findUserByIdentifier(identifier: string): Promise<User | undefined> {
      const candidates = await this.findUserCandidatesByIdentifier(identifier);
      return candidates[0];
    }

    private async runOptionalTxStep(
      tx: any,
      savepointName: string,
      fn: () => Promise<void>,
      label: string
    ): Promise<void> {
      const sp = savepointName.replace(/[^a-zA-Z0-9_]/g, '_');
      await tx.execute(sqlRaw.raw(`SAVEPOINT ${sp}`));
      try {
        await fn();
        await tx.execute(sqlRaw.raw(`RELEASE SAVEPOINT ${sp}`));
      } catch (err: any) {
        try {
          await tx.execute(sqlRaw.raw(`ROLLBACK TO SAVEPOINT ${sp}`));
        } catch {
          // ignore nested rollback error
        }
        if (err?.code === '42P01' || err?.code === '42703') {
          console.log(`Info (${label}): table ou colonne absente (${err.code}), étape ignorée`);
          return;
        }
        throw err;
      }
    }

    private collectS3KeysFromValues(values: unknown[], target: Set<string>): void {
      for (const raw of values) {
        const ptr = resolveS3PointerString(raw);
        if (ptr) {
          const key = extractS3Key(ptr);
          if (key) target.add(key);
        }
      }
    }

    private async cleanupS3KeysBestEffort(keys: Set<string>, context: string): Promise<void> {
      if (keys.size === 0) return;
      for (const key of keys) {
        try {
          await deleteObject(key);
        } catch (err) {
          console.warn(`[${context}] Nettoyage S3 post-commit échoué pour ${key}:`, err);
        }
      }
    }

    private async deleteUserWithinTx(
      tx: any,
      id: number,
      s3KeysToCleanup: Set<string>,
      invalidatedUserIds: Set<number>
    ): Promise<boolean> {
      const existingUsers = await tx.select().from(users).where(eq(users.id, id)).limit(1);
      const user = existingUsers[0];
      if (!user) {
        console.error(`L'utilisateur ${id} n'existe pas ou a déjà été supprimé`);
        return false;
      }

      // 1. Supprimer d'abord l'agent et ses affectations
      await this.runOptionalTxStep(tx, `sp_user_agent_${id}`, async () => {
        const agentRows = await tx.select().from(agents).where(eq(agents.userId, id));
        if (agentRows.length > 0) {
          const agentId = agentRows[0].idAgent;
          await tx.delete(affectations).where(eq(affectations.agentId, agentId));
          await tx.delete(agents).where(eq(agents.idAgent, agentId));
        }
      }, 'deleteUser.agent');

      // 2. Détacher le chasseur si nécessaire
      if (user.hunterId) {
        await tx.update(users)
          .set({ hunterId: null })
          .where(eq(users.id, id));
      }

      // 3. Nullifier createdByUserId dans hunters
      await this.runOptionalTxStep(tx, `sp_user_hunters_creator_${id}`, async () => {
        await tx.update(hunters)
          .set({ createdByUserId: null })
          .where(eq(hunters.createdByUserId, id));
      }, 'deleteUser.huntersCreatedBy');

      // 4. Collecter les clés S3 des pièces jointes de messages puis supprimer les messages
      await this.runOptionalTxStep(tx, `sp_user_messages_${id}`, async () => {
        const msgRows = await tx
          .select({ attachmentPath: messages.attachmentPath })
          .from(messages)
          .where(or(eq(messages.senderId, id), eq(messages.recipientId, id)));
        this.collectS3KeysFromValues(msgRows.map((r: any) => r.attachmentPath), s3KeysToCleanup);
        await tx.delete(messages)
          .where(or(eq(messages.senderId, id), eq(messages.recipientId, id)));
      }, 'deleteUser.messages');

      // 5. Lectures et messages groupés
      await this.runOptionalTxStep(tx, `sp_user_grp_reads_${id}`, async () => {
        await tx.delete(groupMessageReads).where(eq(groupMessageReads.userId, id));
      }, 'deleteUser.groupMessageReads');

      await this.runOptionalTxStep(tx, `sp_user_grp_msgs_${id}`, async () => {
        const grpRows = await tx
          .select({ attachmentPath: groupMessages.attachmentPath })
          .from(groupMessages)
          .where(eq(groupMessages.senderId, id));
        this.collectS3KeysFromValues(grpRows.map((r: any) => r.attachmentPath), s3KeysToCleanup);
        await tx.delete(groupMessages).where(eq(groupMessages.senderId, id));
      }, 'deleteUser.groupMessages');

      // 6. Domaines utilisateur
      await this.runOptionalTxStep(tx, `sp_user_domains_${id}`, async () => {
        await tx.delete(userDomains).where(eq(userDomains.userId, id));
      }, 'deleteUser.userDomains');
      invalidatedUserIds.add(id);

      // 7. Abonnements push, sessions actives et demandes de permis
      await this.runOptionalTxStep(tx, `sp_user_push_${id}`, async () => {
        await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, id));
      }, 'deleteUser.pushSubscriptions');

      await this.runOptionalTxStep(tx, `sp_user_sessions_${id}`, async () => {
        await tx.execute(sql`DELETE FROM user_sessions WHERE user_id = ${id}`);
      }, 'deleteUser.userSessions');

      await this.runOptionalTxStep(tx, `sp_user_permits_req_${id}`, async () => {
        await tx.delete(permitRequests).where(eq(permitRequests.userId, id));
      }, 'deleteUser.permitRequests');

      // 8. Finalement supprimer l'utilisateur
      const result = await tx.delete(users).where(eq(users.id, id)).returning();
      return result.length > 0;
    }

    async deleteUser(id: number): Promise<boolean> {
      const s3KeysToCleanup = new Set<string>();
      const invalidatedUserIds = new Set<number>();
      try {
        console.log(`Tentative de suppression transactionnelle de l'utilisateur ${id}`);
        const success = await db.transaction(async (tx) => {
          return await this.deleteUserWithinTx(tx, id, s3KeysToCleanup, invalidatedUserIds);
        });

        for (const uid of invalidatedUserIds) {
          invalidateUserDomainsCache(uid);
        }
        if (success) {
          await this.cleanupS3KeysBestEffort(s3KeysToCleanup, `deleteUser:${id}`);
        }
        console.log(`Résultat de la suppression de l'utilisateur ${id}:`, success ? "Succès" : "Échec");
        return success;
      } catch (error) {
        console.error(`Erreur lors de la suppression transactionnelle de l'utilisateur ${id}:`, error);
        return false;
      }
    }

    async getUsersByRole(role: string): Promise<User[]> {
      try {
        const results = await db.select().from(users).where(sql`${users.role} = ${role}`);
        return results;
      } catch (error) {
        console.error(`Erreur lors de la récupération des utilisateurs avec le rôle ${role}:`, error);
        return [];
      }
    }

    async getUsersWithoutHunterProfile(): Promise<User[]> {
      try {
        const result = await db
          .select()
          .from(users)
          .where(sql`${users.hunterId} IS NULL OR ${users.hunterId} = 0`)
          .orderBy(desc(users.createdAt)); // Optionnel: ordonner pour la cohérence
        return result;
      } catch (error) {
        console.error("Error fetching users without hunter profile:", error);
        throw new Error("Failed to fetch users without hunter profile");
      }
    }

    // Méthodes stub pour les tuteurs (Guardians) - anciennes fonctionnalités supprimées
    async getGuardian(id: number): Promise<Guardian | undefined> {
      console.log('getGuardian est désactivé');
      return undefined;
    }

    async getGuardianByIdNumber(idNumber: string): Promise<Guardian | undefined> {
      console.log('getGuardianByIdNumber est désactivé');
      return undefined;
    }

    async getAllGuardians(): Promise<Guardian[]> {
      console.log('getAllGuardians est désactivé');
      return [];
    }

    async getGuardiansByHunter(hunterId: number): Promise<Guardian[]> {
      console.log('getGuardiansByHunter est désactivé');
      return [];
    }

    async createGuardian(guardian: InsertGuardian): Promise<Guardian> {
      console.log('createGuardian est désactivé');
      throw new Error('La fonctionnalité de création de tuteurs a été désactivée');
    }

    async updateGuardian(id: number, guardian: Partial<InsertGuardian>): Promise<Guardian | undefined> {
      console.log('updateGuardian est désactivé');
      return undefined;
    }

    async deleteGuardian(id: number): Promise<boolean> {
      console.log('deleteGuardian est désactivé');
      return false;
    }

    // Hunter operations
    async getHunter(id: number): Promise<Hunter | undefined> {
      try {
        const result = await db.select().from(hunters).where(eq(hunters.id, id)).limit(1);
        return result[0];
      } catch (err) {
        console.error('[storage.getHunter] erreur lors de la sélection du chasseur:', err);
        return undefined;
      }
    }

    async getHunterByIdNumber(idNumber: string): Promise<Hunter | undefined> {
      const result = await db.select().from(hunters).where(sql`lower(${hunters.idNumber}) = lower(${idNumber})`);
      return result[0];
    }

    async getHunterByPhone(phone: string): Promise<Hunter | undefined> {
      const result = await db.select().from(hunters).where(eq(hunters.phone, phone));
      return result[0];
    }

    async getAllHunters(): Promise<Hunter[]> {
      // Cache en mémoire de la détection de colonne (évite une requête information_schema à chaque chargement)
      try {
        if ((this as any)._cachedHunterZoneColumn === undefined) {
          const existsDepartement = await db.execute(sqlRaw`
            SELECT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'hunters' AND column_name = 'departement'
            ) AS exists;
          `);
          const hasDepartement = Array.isArray(existsDepartement) && (existsDepartement as any)[0]?.exists === true;
          (this as any)._cachedHunterZoneColumn = hasDepartement ? 'departement' : 'zone';
        }
        const zoneColumn: string = (this as any)._cachedHunterZoneColumn;

        const rows = await db.execute(sqlRaw.raw(`
          SELECT
            id,
            first_name AS "firstName",
            last_name AS "lastName",
            date_of_birth AS "dateOfBirth",
            category,
            id_number AS "idNumber",
            phone,
            address,
            profession,
            nationality,
            region,
            ${zoneColumn} AS "departement",
            ${zoneColumn} AS "zone",
            created_by_user_id AS "createdByUserId",
            created_by_role_snapshot AS "createdByRoleSnapshot",
            created_by_region_snapshot AS "createdByRegionSnapshot",
            created_by_departement_snapshot AS "createdByDepartementSnapshot",
            is_active AS "isActive",
            is_minor AS "isMinor",
            created_at AS "createdAt"
          FROM hunters
          ORDER BY created_at DESC
        `));

        console.log(`${Array.isArray(rows) ? (rows as any[]).length : 0} chasseurs trouvés`);
        return rows as unknown as Hunter[];
      } catch (err) {
        console.error('[storage.getAllHunters] erreur lors de la sélection des chasseurs:', err);
        return [];
      }
    }

    async getHuntersByRegion(region: string): Promise<Hunter[]> {
      return await db.select().from(hunters).where(eq(hunters.region, region));
    }

    async getHuntersByDepartement(departement: string): Promise<Hunter[]> {
      // Cette méthode récupère les chasseurs qui ont un département spécifié correspondant au département donné
      // Nous incluons également les chasseurs qui ont des permis actifs dans ce département

      // 1. D'abord récupérer tous les chasseurs explicitement assignés à ce département
      const huntersInDepartement = await db.select()
        .from(hunters)
        .where(eq(hunters.departement, departement));

      // 2. Récupérer les IDs de ces chasseurs pour les exclure plus tard
      const hunterIdsInDepartement = huntersInDepartement.map(h => h.id);

      // 3. Récupérer les permis délivrés pour ce département
      const permitsInDepartement = await db.select()
        .from(permits)
        .where(eq(permits.area, departement));

      // 4. Extraire les hunterId uniques de ces permis
      const hunterIdsWithPermits = Array.from(new Set(permitsInDepartement.map(p => p.hunterId)));

      // 5. Filtrer pour exclure les chasseurs déjà présents dans huntersInDepartement
      const additionalHunterIds = hunterIdsWithPermits.filter(id => !hunterIdsInDepartement.includes(id));

      if (additionalHunterIds.length === 0) {
        // Si aucun chasseur supplémentaire trouvé, retourner simplement les premiers résultats
        return huntersInDepartement;
      }

      // 6. Récupérer les chasseurs supplémentaires
      const additionalHunters = await db.select()
        .from(hunters)
        .where(additionalHunterIds.length > 0 ?
          or(...additionalHunterIds.map((id: number) => eq(hunters.id, id))) :
          sql`false`);

      // 7. Combiner les deux ensembles de résultats
      return [...huntersInDepartement, ...additionalHunters];
    }

    async createHunter(insertHunter: InsertHunter): Promise<Hunter> {
      try {
        // Convertir la date en chaîne de caractères au format ISO pour éviter l'erreur de type Date
        // Le problème vient du fait que PostgreSQL attend une chaîne de caractères et non un objet Date

        // On prépare une copie des données pour ne pas modifier l'original
        const hunterData = {
          ...insertHunter,
          // Assurons-nous que la date est au format YYYY-MM-DD (chaîne de caractères)
          // pour éviter les erreurs de type Date
          dateOfBirth: typeof insertHunter.dateOfBirth === 'string'
            ? insertHunter.dateOfBirth
            : (isDateObject(insertHunter.dateOfBirth)
                ? (insertHunter.dateOfBirth as Date).toISOString().split('T')[0]
                : String(insertHunter.dateOfBirth)),
        };

        console.log("Données du chasseur formatées:", hunterData); // Log de débogage

        const result = await db.insert(hunters).values(hunterData).returning();

        console.log("Hunter créé avec succès:", result[0]); // Log de débogage
        return result[0];
      } catch (error) {
        console.error("Erreur lors de la création du chasseur dans le stockage:", error);
        throw error; // Propager l'erreur pour un meilleur débogage
      }
    }

    async updateHunter(id: number, hunterData: Partial<InsertHunter>): Promise<Hunter | undefined> {
      const result = await db.update(hunters)
        .set({ ...hunterData, version: sql`${hunters.version} + 1` } as any)
        .where(eq(hunters.id, id))
        .returning();
      return result[0];
    }

    async updateHunterWithVersion(
      id: number,
      hunterData: Partial<InsertHunter>,
      expectedVersion: number | null
    ): Promise<
      | { status: 'updated'; hunter: Hunter }
      | { status: 'not_found' }
      | { status: 'conflict'; currentHunter: Hunter }
    > {
      const whereClause =
        expectedVersion !== null
          ? and(eq(hunters.id, id), eq(hunters.version, expectedVersion))
          : eq(hunters.id, id);

      const result = await db
        .update(hunters)
        .set({ ...hunterData, version: sql`${hunters.version} + 1` } as any)
        .where(whereClause)
        .returning();

      if (result[0]) {
        return { status: 'updated', hunter: result[0] };
      }

      const current = await this.getHunter(id);
      if (!current) {
        return { status: 'not_found' };
      }
      return { status: 'conflict', currentHunter: current };
    }

    async activateHunterProfile(id: number): Promise<Hunter | undefined> {
      const result = await db.update(hunters)
        .set({ isActive: true, version: sql`${hunters.version} + 1` } as any)
        .where(eq(hunters.id, id))
        .returning();
      return result[0];
    }

    async activateHunterProfileWithVersion(
      id: number,
      expectedVersion: number | null
    ): Promise<
      | { status: 'updated'; hunter: Hunter }
      | { status: 'not_found' }
      | { status: 'conflict'; currentHunter: Hunter }
    > {
      const whereClause =
        expectedVersion !== null
          ? and(eq(hunters.id, id), eq(hunters.version, expectedVersion))
          : eq(hunters.id, id);

      const result = await db
        .update(hunters)
        .set({ isActive: true, version: sql`${hunters.version} + 1` } as any)
        .where(whereClause)
        .returning();

      if (result[0]) {
        return { status: 'updated', hunter: result[0] };
      }

      const current = await this.getHunter(id);
      if (!current) return { status: 'not_found' };
      return { status: 'conflict', currentHunter: current };
    }

    async suspendHunterWithVersion(
      id: number,
      expectedVersion: number | null
    ): Promise<
      | { status: 'updated'; hunter: Hunter }
      | { status: 'not_found' }
      | { status: 'conflict'; currentHunter: Hunter }
    > {
      const whereClause =
        expectedVersion !== null
          ? and(eq(hunters.id, id), eq(hunters.version, expectedVersion))
          : eq(hunters.id, id);

      // Mise à jour atomique du chasseur avant la suspension des permis associés
      const result = await db
        .update(hunters)
        .set({ isActive: false, version: sql`${hunters.version} + 1` } as any)
        .where(whereClause)
        .returning();

      if (!result[0]) {
        const current = await this.getHunter(id);
        if (!current) return { status: 'not_found' };
        return { status: 'conflict', currentHunter: current };
      }

      try {
        const hunterPermits = await this.getPermitsByHunterId(id);
        for (const permit of hunterPermits) {
          if (permit.status === 'active') {
            await db.update(permits)
              .set({ status: 'suspended', version: sql`${permits.version} + 1` } as any)
              .where(eq(permits.id, permit.id));
          }
        }
      } catch (e) {
        console.warn(`[suspendHunterWithVersion] Erreur suspension permis chasseur ${id}:`, e);
      }

      return { status: 'updated', hunter: result[0] };
    }

    async suspendHunter(id: number): Promise<Hunter | undefined> {
      try {
        console.log(`🔒 Tentative de suspension du chasseur ${id}`);

        // 1. Vérifier si le chasseur existe
        const hunter = await this.getHunter(id);
        if (!hunter) {
          console.error(`❌ Le chasseur ${id} n'existe pas`);
          return undefined;
        }

        // 2. Suspendre tous les permis associés au chasseur
        const hunterPermits = await this.getPermitsByHunterId(id);
        console.log(`🔍 Le chasseur ${id} possède ${hunterPermits.length} permis`);

        if (hunterPermits.length > 0) {
          for (const permit of hunterPermits) {
            if (permit.status === 'active') {
              console.log(`🔄 Suspension du permis ${permit.id} (${permit.permitNumber})`);

              // Mettre à jour le statut des permis en "suspended"
              await db.update(permits)
                .set({ status: 'suspended' })
                .where(eq(permits.id, permit.id));
            }
          }
        }

        // 3. Suspendre le chasseur en désactivant son statut
        console.log(`🔒 Suspension du chasseur ${id}`);
        const result = await db.update(hunters)
          .set({ isActive: false })
          .where(eq(hunters.id, id))
          .returning();

        // 4. Suspendre également le compte utilisateur associé
        try {
          const user = await db.select().from(users).where(eq(users.hunterId, id));
          if (user.length > 0) {
            console.log(`🔒 Suspension de l'utilisateur associé ${user[0].id} (${user[0].username})`);
            await db.update(users)
              .set({ isSuspended: true })
              .where(eq(users.hunterId, id));
          }
        } catch (userError) {
          console.error("❗️ Erreur lors de la suspension de l'utilisateur:", userError);
        }

        return result[0];
      } catch (error) {
        console.error("Erreur lors de la suspension du chasseur:", error);
        return undefined;
      }
    }

    async deleteHunter(id: number, force: boolean = false): Promise<boolean> {
      const s3KeysToCleanup = new Set<string>();
      const invalidatedUserIds = new Set<number>();
      try {
        console.log(`🚀 Tentative de suppression transactionnelle du chasseur ${id}, force=${force}`);

        const success = await db.transaction(async (tx) => {
          // 1. Vérifier que le chasseur existe
          const existingHunterRows = await tx.select().from(hunters).where(eq(hunters.id, id)).limit(1);
          if (existingHunterRows.length === 0) {
            console.error(`❓ Le chasseur ${id} n'existe pas ou a déjà été supprimé`);
            return false;
          }

          // 2. Récupérer les permis associés au chasseur
          const hunterPermits = await tx.select().from(permits).where(eq(permits.hunterId, id));
          const activePermits = hunterPermits.filter((p: any) => p.status === 'active');
          if (activePermits.length > 0 && !force) {
            console.error(`❌ Suppression refusée : Le chasseur ${id} possède ${activePermits.length} permis actifs et force=false`);
            return false;
          }

          // 3. Suspendre les permis actifs au lieu de les supprimer
          if (activePermits.length > 0) {
            await tx.update(permits)
              .set({ status: 'suspended' })
              .where(and(eq(permits.hunterId, id), eq(permits.status, 'active')));
          }

          // 4. Collecter les pointeurs S3 des pièces jointes chasseur avant suppression
          await this.runOptionalTxStep(tx, `sp_hunter_att_${id}`, async () => {
            const attRows = await tx
              .select({
                idCardData: hunterAttachments.idCardData,
                weaponPermitData: hunterAttachments.weaponPermitData,
                hunterPhotoData: hunterAttachments.hunterPhotoData,
                treasuryStampData: hunterAttachments.treasuryStampData,
                weaponReceiptData: hunterAttachments.weaponReceiptData,
                insuranceData: hunterAttachments.insuranceData,
                moralCertificateData: hunterAttachments.moralCertificateData,
              })
              .from(hunterAttachments)
              .where(eq(hunterAttachments.hunterId, id));
            for (const row of attRows) {
              this.collectS3KeysFromValues([
                row.idCardData,
                row.weaponPermitData,
                row.hunterPhotoData,
                row.treasuryStampData,
                row.weaponReceiptData,
                row.insuranceData,
                row.moralCertificateData,
              ], s3KeysToCleanup);
            }
            await tx.delete(hunterAttachments).where(eq(hunterAttachments.hunterId, id));
          }, 'deleteHunter.hunterAttachments');

          // 5. Supprimer définitivement les utilisateurs associés dans la même transaction
          const linkedUsers = await tx.select({ id: users.id }).from(users).where(eq(users.hunterId, id));
          for (const u of linkedUsers) {
            await this.deleteUserWithinTx(tx, u.id, s3KeysToCleanup, invalidatedUserIds);
          }

          // 6. Supprimer les tables dépendantes métier
          await this.runOptionalTxStep(tx, `sp_hunter_assoc_${id}`, async () => {
            await tx.delete(guideHunterAssociations).where(eq(guideHunterAssociations.hunterId, id));
          }, 'deleteHunter.guideAssociations');

          await this.runOptionalTxStep(tx, `sp_hunter_taxes_${id}`, async () => {
            await tx.delete(taxes).where(eq(taxes.hunterId, id));
          }, 'deleteHunter.taxes');

          await this.runOptionalTxStep(tx, `sp_hunter_req_${id}`, async () => {
            await tx.delete(permitRequests).where(eq(permitRequests.hunterId, id));
          }, 'deleteHunter.permitRequests');

          await this.runOptionalTxStep(tx, `sp_hunter_reports_${id}`, async () => {
            await tx.delete(huntingReports).where(eq(huntingReports.hunterId, id));
          }, 'deleteHunter.huntingReports');

          // 7. Supprimer le chasseur
          const result = await tx.delete(hunters).where(eq(hunters.id, id)).returning();
          return result.length > 0;
        });

        for (const uid of invalidatedUserIds) {
          invalidateUserDomainsCache(uid);
        }
        if (success) {
          await this.cleanupS3KeysBestEffort(s3KeysToCleanup, `deleteHunter:${id}`);
        }
        console.log(`📊 Résultat de la suppression du chasseur ${id}:`, success ? "Succès ✓" : "Échec ×");
        return success;
      } catch (error) {
        console.error("Erreur lors de la suppression transactionnelle du chasseur:", error);
        return false;
      }
    }

    // Permit operations
    async getPermit(id: number): Promise<Permit | undefined> {
      const result = await db.select().from(permits).where(eq(permits.id, id));
      return result[0];
    }

    async getPermitByNumber(permitNumber: string): Promise<Permit | undefined> {
      const result = await db.select().from(permits).where(eq(permits.permitNumber, permitNumber));
      return result[0];
    }

    async getPermitsByHunterId(hunterId: number): Promise<Permit[]> {
      return await db.select().from(permits).where(eq(permits.hunterId, hunterId));
    }

    async getAllPermits(): Promise<PermitWithHunterInfo[]> {
      try {
        const results = await db.select({
          // Select only the permit fields (all columns are safe here)
          permit: permits,
          // Select ONLY the hunter columns we actually need to avoid missing-column errors
          hunterFirstName: hunters.firstName,
          hunterLastName: hunters.lastName,
          hunterIdNumber: hunters.idNumber,
        })
        .from(permits)
        .leftJoin(hunters, eq(permits.hunterId, hunters.id))
        .orderBy(desc(permits.createdAt));

        return results.map(r => ({
          ...r.permit,
          hunterFirstName: r.hunterFirstName || undefined,
          hunterLastName: r.hunterLastName || undefined,
          hunterIdNumber: r.hunterIdNumber || undefined,
        }));
      } catch (error) {
        console.error('Erreur lors de la récupération de tous les permis:', error);
        throw error;
      }
    }

    async getSuspendedPermits(): Promise<Permit[]> {
      // Sélectionner toutes les colonnes pour respecter le type Permit
      return await db.select().from(permits)
        .where(eq(permits.status, 'suspended'))
        .orderBy(desc(permits.createdAt));
    }

    async getActivePermitsByHunterId(hunterId: number): Promise<Permit[]> {
      const today = new Date().toISOString().split('T')[0];
      return db
        .select()
        .from(permits)
        .where(
          and(
            eq(permits.hunterId, hunterId),
            gte(permits.expiryDate, today)
          )
        );
    }

    async getExpiredPermitsByHunterId(hunterId: number): Promise<Permit[]> {
      const today = new Date().toISOString().split('T')[0];
      return db
        .select()
        .from(permits)
        .where(
          and(
            eq(permits.hunterId, hunterId),
            lt(permits.expiryDate, today)
          )
        );
    }

    async createPermit(permitData: InsertPermit): Promise<Permit> {
      const valuesToInsert = {
        ...permitData,
        price: String(permitData.price),
        issueDate: formatDateForDB(permitData.issueDate) ?? todayDateStr(),
        expiryDate: formatDateForDB(permitData.expiryDate) ?? todayDateStr(),
      };
      // Assurez-vous que permit_number est bien dans les données et non permitNumber
      const result = await db.insert(permits).values(valuesToInsert).returning();
      return result[0];
    }

    async updatePermit(id: number, permitData: Partial<InsertPermit>): Promise<Permit | undefined> {
      const valuesToUpdate: { [key: string]: any } = { ...permitData };

      if (permitData.issueDate !== undefined) {
        const v = formatDateForDB(permitData.issueDate);
        if (v !== null) valuesToUpdate.issueDate = v; else delete valuesToUpdate.issueDate;
      }
      if (permitData.expiryDate !== undefined) {
        const v = formatDateForDB(permitData.expiryDate);
        if (v !== null) valuesToUpdate.expiryDate = v; else delete valuesToUpdate.expiryDate;
      }
      // permits.price is TEXT in DB, InsertPermit.price is number from Zod
      if (permitData.price !== undefined) {
        valuesToUpdate.price = String(permitData.price);
      }

      const result = await db.update(permits)
        .set(valuesToUpdate)
        .where(eq(permits.id, id))
        .returning();
      return result[0];
    }

    async renewPermit(id: number, expiryDate: Date): Promise<Permit | undefined> {
      const formattedDate = expiryDate.toISOString().split('T')[0]; // Format as YYYY-MM-DD
      const result = await db.update(permits)
        .set({
          expiryDate: formattedDate,
          status: 'active'
        })
        .where(eq(permits.id, id))
        .returning();
      return result[0];
    }

    async suspendPermit(id: number): Promise<Permit | undefined> {
      console.log("Suspension de permis ID:", id);
      try {
        // Corrigé : type defini explicitement pour corriger les problèmes
        const updateData = { status: 'suspended' as const };
        const result = await db.update(permits)
          .set(updateData)
          .where(eq(permits.id, id))
          .returning();

        console.log("Résultat de la requête SQL:", result);
        return result[0];
      } catch (error) {
        console.error("Erreur dans storage.suspendPermit:", error);
        throw error;
      }
    }

    // Fonction principale pour supprimer un permis
    // La fonction ci-dessous est remplacée par celle plus complète qui vérifie les taxes associées

    async deleteAllSuspendedPermits(): Promise<Permit[]> {
      return await db.delete(permits)
        .where(eq(permits.status, 'suspended'))
        .returning();
    }

    async deletePermitBatch(permitIds: number[]): Promise<Permit[]> {
      return await db.delete(permits)
        .where(inArray(permits.id, permitIds))
        .returning();
    }

    async upgradePermit(id: number, newType: string, additionalPrice: number): Promise<Permit | undefined> {
      // Récupérer le permis actuel
      const currentPermit = await this.getPermit(id);
      if (!currentPermit) return undefined;

      // Calculer le nouveau prix (prix actuel + supplément)
      const newPrice = parseFloat(currentPermit.price.toString()) + additionalPrice;

      // Mettre à jour le permis avec le nouveau type et prix
      const result = await db.update(permits)
        .set({
          type: newType,
          price: String(newPrice) // Convertir le prix en chaîne de caractères
        })
        .where(eq(permits.id, id))
        .returning();

      return result[0];
    }

    async deletePermit(id: number): Promise<boolean> {
      console.log("Tentative de suppression du permis ID:", id);

      try {
        // Vérifier d'abord si le permis a des taxes associées
        const permitTaxes = await this.getTaxesByPermitId(id);
        if (permitTaxes.length > 0) {
          console.log("Suppression annulée: le permis a des taxes associées");
          return false; // Ne pas supprimer le permis s'il a des taxes
        }

        const result = await db.delete(permits).where(eq(permits.id, id)).returning();
        console.log("Résultat de la suppression:", result);
        return result.length > 0;
      } catch (error) {
        console.error("Erreur lors de la suppression du permis:", error);
        throw error;
      }
    }

    // Tax operations
    async getTax(id: number): Promise<Tax | undefined> {
      const result = await db.select().from(taxes).where(eq(taxes.id, id));
      return result[0];
    }

    async getTaxesByHunterId(hunterId: number): Promise<Tax[]> {
      return await db.select().from(taxes).where(eq(taxes.hunterId, hunterId));
    }

    async getTaxesByPermitId(permitId: number): Promise<Tax[]> {
      return await db.select().from(taxes).where(eq(taxes.permitId, permitId));
    }

    async getAllTaxes(): Promise<Tax[]> {
      // Sélectionner toutes les colonnes pour respecter le type Tax
      return await db.select().from(taxes).orderBy(desc(taxes.createdAt));
    }

    async createTax(taxData: InsertTax): Promise<Tax> {
      const valuesToInsert = {
        ...taxData,
        issueDate: formatDateForDB(taxData.issueDate) ?? todayDateStr(),
        // taxes.amount is TEXT in DB, InsertTax.amount is number from Zod
        amount: String(taxData.amount),
        // taxes.quantity is INTEGER in DB, InsertTax.quantity is number from Zod
        // Ensure quantity is a number (already handled if InsertTax.quantity is number)
        quantity: typeof taxData.quantity === 'string' ? parseInt(taxData.quantity, 10) : taxData.quantity,
      };
      const result = await db.insert(taxes).values(valuesToInsert).returning();
      return result[0];
    }

    async updateTax(id: number, taxData: Partial<InsertTax>): Promise<Tax | undefined> {
      const valuesToUpdate: { [key: string]: any } = { ...taxData };

      if (taxData.issueDate !== undefined) {
        const v = formatDateForDB(taxData.issueDate);
        if (v !== null) valuesToUpdate.issueDate = v; else delete valuesToUpdate.issueDate;
      }
      // taxes.amount is TEXT in DB, InsertTax.amount is number from Zod
      if (taxData.amount !== undefined) {
        valuesToUpdate.amount = String(taxData.amount);
      }
      // taxes.quantity is INTEGER in DB, InsertTax.quantity is number from Zod
      if (taxData.quantity !== undefined) {
        // Ensure quantity is a number
        valuesToUpdate.quantity = typeof taxData.quantity === 'string' ? parseInt(taxData.quantity, 10) : taxData.quantity;
      }

      const result = await db.update(taxes)
        .set(valuesToUpdate)
        .where(eq(taxes.id, id))
        .returning();
      return result[0];
    }

    // Permit request operations
    async isHunterDocumentLocked(hunterId: number, documentType: string): Promise<{ locked: boolean, reason?: string }> {
      const toBaseNameLocal = (type: string) => {
        if (!type) return null;
        const map: Record<string, string> = {
          idcarddocument: 'id_card',
          weaponpermit: 'weapon_permit',
          hunterphoto: 'hunter_photo',
          treasurystamp: 'treasury_stamp',
          weaponreceipt: 'weapon_receipt',
          insurance: 'insurance',
          moralcertificate: 'moral_certificate'
        };
        return map[type.toLowerCase().replace(/[^a-z]/g, '')] || null;
      };

      const base = toBaseNameLocal(documentType);
      // Photo de profil chasseur et pièces optionnelles (Club de Tir / justificatif) restent modifiables
      if (base === 'hunter_photo' || base === 'moral_certificate') {
        return { locked: false };
      }

      // 1. Bloquer les pièces obligatoires si une demande de permis est actuellement en attente
      const [pendingRequests, validPermits] = await Promise.all([
        db.select({ id: permitRequests.id }).from(permitRequests)
          .where(and(
            eq(permitRequests.hunterId, hunterId),
            eq(permitRequests.status, 'pending')
          )).limit(1),
        db.select({ id: permits.id }).from(permits)
          .where(and(
            eq(permits.hunterId, hunterId),
            eq(permits.status, 'active')
          )).limit(1),
      ]);

      if (pendingRequests.length > 0) {
        const hunter = await db
          .select({ firstName: hunters.firstName, lastName: hunters.lastName })
          .from(hunters)
          .where(eq(hunters.id, hunterId))
          .limit(1)
          .then(res => res[0]);
        const hunterName = hunter ? `${hunter.firstName} ${hunter.lastName}` : 'ce chasseur';
        return { locked: true, reason: `Modification refusée : ${hunterName} possède une demande de permis en attente (N° ${pendingRequests[0].id}).` };
      }

      // 2. Si le chasseur possède un permis actif, verrouiller uniquement les pièces déjà fournies et non expirées (projection légère sans BYTEA)
      if (validPermits.length > 0 && base) {
        const hasExpiryCol = ['id_card', 'weapon_permit', 'treasury_stamp', 'weapon_receipt', 'insurance'].includes(base);
        const attRes: any = hasExpiryCol
          ? await db.execute(sql`
              SELECT
                ${sql.raw('"' + base + '_name"')} AS doc_name,
                ${sql.raw('"' + base + '_expiry_date"')} AS doc_expiry_date
              FROM hunter_attachments
              WHERE hunter_id = ${hunterId}
              LIMIT 1
            ` as any)
          : await db.execute(sql`
              SELECT
                ${sql.raw('"' + base + '_name"')} AS doc_name
              FROM hunter_attachments
              WHERE hunter_id = ${hunterId}
              LIMIT 1
            ` as any);
        const existingRow: any = Array.isArray(attRes) ? attRes[0] : attRes?.rows?.[0] ?? attRes?.[0];
        const hasFile = Boolean(existingRow?.doc_name);
        if (!hasFile) {
          return { locked: false };
        }

        let isExpired = false;
        if (existingRow?.doc_expiry_date) {
          const expDate = new Date(existingRow.doc_expiry_date);
          if (!isNaN(expDate.getTime()) && expDate < new Date()) {
            isExpired = true;
          }
        }

        if (!isExpired) {
          return { locked: true, reason: 'Ce document est lié à un permis actif et n\'est pas expiré.' };
        }
      }

      return { locked: false };
    }

    async getPermitRequest(id: number): Promise<PermitRequest | undefined> {
      const result = await db.select().from(permitRequests).where(eq(permitRequests.id, id));
      return result[0];
    }

    async getPermitRequestsByUserId(userId: number): Promise<PermitRequest[]> {
      return await db.select().from(permitRequests).where(eq(permitRequests.userId, userId));
    }

    async getPermitRequestsByHunterId(hunterId: number): Promise<PermitRequest[]> {
      return await db.select().from(permitRequests).where(eq(permitRequests.hunterId, hunterId));
    }

    async getAllPermitRequests(): Promise<PermitRequest[]> {
      return await db.select().from(permitRequests).orderBy(desc(permitRequests.createdAt));
    }

    async getPendingPermitRequests(): Promise<PermitRequest[]> {
      return await db.select()
        .from(permitRequests)
        .where(eq(permitRequests.status, 'pending'))
        .orderBy(desc(permitRequests.createdAt));
    }

    async createPermitRequest(data: InsertPermitRequest): Promise<PermitRequest> {
      console.log("Données reçues pour la création de la demande de permis:", data);

      // Based on insertPermitRequestSchema, 'status' is omitted.
      // Lint errors suggest 'requestDate' is also not on the inferred type of 'data',
      // despite not being explicitly omitted in schema.ts. We will rely on DB defaults.

      const valuesToInsert = {
        // Spread known and expected properties from data, as per InsertPermitRequest type
        hunterId: data.hunterId,
        userId: data.userId,
        requestedType: data.requestedType,
        requestedCategory: data.requestedCategory,
        // Optional fields from Zod schema (nullable in DB, not omitted from Zod schema)
        ...(data.reason && { reason: data.reason }),
        ...(data.region && { region: data.region }),
        // 'requestDate' will use DB default (defaultNow())
        // 'status' will use DB default ('pending')
        // 'notes' is omitted from Zod schema, so not included here.
        // 'createdAt' and 'updatedAt' will use DB defaults.
      };

      const result = await db.insert(permitRequests)
        .values(valuesToInsert)
        .returning();

      const newPermitRequest = result[0];

      // Si une région est spécifiée dans la demande de permis, mettre à jour le chasseur
      if (newPermitRequest.region && newPermitRequest.hunterId) {
        try {
          await db.update(hunters)
            .set({ region: newPermitRequest.region })
            .where(eq(hunters.id, newPermitRequest.hunterId));
          console.log(`✅ Région du chasseur ${newPermitRequest.hunterId} mise à jour avec ${newPermitRequest.region}`);
        } catch (error) {
          console.error("❌ Erreur lors de la mise à jour de la région du chasseur:", error);
        }
      }
      return newPermitRequest;
    }

    async updatePermitRequest(id: number, permitRequestData: Partial<InsertPermitRequest>): Promise<PermitRequest | undefined> {
      const result = await db.update(permitRequests)
        .set(permitRequestData)
        .where(eq(permitRequests.id, id))
        .returning();
      return result[0];
    }

    async approvePermitRequest(id: number, notes?: string): Promise<PermitRequest | undefined> {
      const now = new Date();

      // D'abord, obtenez la demande de permis
      const permitRequestToApprove = await this.getPermitRequest(id);
      if (!permitRequestToApprove) {
        return undefined;
      }

      // Mettre à jour la région du chasseur si elle est définie dans la demande
      if (permitRequestToApprove.region && permitRequestToApprove.hunterId) {
        try {
          await db.update(hunters)
            .set({ region: permitRequestToApprove.region })
            .where(eq(hunters.id, permitRequestToApprove.hunterId));

          console.log(`✅ Région du chasseur ${permitRequestToApprove.hunterId} mise à jour avec ${permitRequestToApprove.region} lors de l'approbation`);
        } catch (error) {
          console.error("❌ Erreur lors de la mise à jour de la région du chasseur pendant l'approbation:", error);
          // Ne pas échouer l'approbation si la mise à jour de la région échoue
        }
      }

      const result = await db.update(permitRequests)
        .set({
          status: 'approved',
          notes: notes,
          updatedAt: now
        })
        .where(eq(permitRequests.id, id))
        .returning();
      return result[0];
    }

    async rejectPermitRequest(id: number, notes?: string): Promise<PermitRequest | undefined> {
      const now = new Date();
      const result = await db.update(permitRequests)
        .set({
          status: 'rejected',
          notes: notes,
          updatedAt: now
        })
        .where(eq(permitRequests.id, id))
        .returning();
      return result[0];
    }

    async deletePermitRequest(id: number): Promise<boolean> {
      const result = await db.delete(permitRequests).where(eq(permitRequests.id, id)).returning();
      return result.length > 0;
    }

    // Hunting report operations
    async getHuntingReport(id: number): Promise<HuntingReport | undefined> {
      const result = await db.select().from(huntingReports).where(eq(huntingReports.id, id));
      return result[0];
    }

    async getHuntingReportsByUserId(userId: number): Promise<HuntingReport[]> {
      return await db.select().from(huntingReports).where(eq(huntingReports.userId, userId));
    }

    async getHuntingReportsByHunterId(hunterId: number): Promise<HuntingReport[]> {
      return await db.select({
        id: huntingReports.id,
        hunterId: huntingReports.hunterId,
        userId: huntingReports.userId,
        permitId: huntingReports.permitId,
        location: huntingReports.location,
        reportDate: huntingReports.reportDate,
        latitude: huntingReports.latitude,
        longitude: huntingReports.longitude,
        version: huntingReports.version,
        createdAt: huntingReports.createdAt,
        updatedAt: huntingReports.updatedAt
      }).from(huntingReports).where(eq(huntingReports.hunterId, hunterId)).orderBy(desc(huntingReports.createdAt));
    }

    async getHuntingReportsByPermitId(permitId: number): Promise<HuntingReport[]> {
      return await db.select().from(huntingReports).where(eq(huntingReports.permitId, permitId));
    }

    async getAllHuntingReports(): Promise<HuntingReport[]> {
      return await db.select({
        id: huntingReports.id,
        hunterId: huntingReports.hunterId,
        userId: huntingReports.userId,
        permitId: huntingReports.permitId,
        location: huntingReports.location,
        reportDate: huntingReports.reportDate,
        latitude: huntingReports.latitude,
        longitude: huntingReports.longitude,
        version: huntingReports.version,
        createdAt: huntingReports.createdAt,
        updatedAt: huntingReports.updatedAt
      }).from(huntingReports).orderBy(desc(huntingReports.createdAt));
    }

    async createHuntingReport(huntingReport: InsertHuntingReport): Promise<HuntingReport> {
      const valuesToInsert = {
        ...huntingReport,
        reportDate: formatDateForDB(huntingReport.reportDate) ?? todayDateStr(),
        // Assuming latitude and longitude in schema are strings, convert if numbers are passed
        latitude: huntingReport.latitude !== null && huntingReport.latitude !== undefined ? String(huntingReport.latitude) : null,
        longitude: huntingReport.longitude !== null && huntingReport.longitude !== undefined ? String(huntingReport.longitude) : null,
      };
      const result = await db.insert(huntingReports).values(valuesToInsert).returning();
      return result[0];
    }

    async updateHuntingReport(
      id: number,
      huntingReportData: Partial<InsertHuntingReport>,
      expectedVersion?: number | null
    ): Promise<HuntingReport | undefined> {
      const valuesToUpdate: { [key: string]: any } = { ...huntingReportData };

      if (huntingReportData.reportDate !== undefined) {
        const v = formatDateForDB(huntingReportData.reportDate);
        if (v !== null) valuesToUpdate.reportDate = v; else delete valuesToUpdate.reportDate;
      }
      // Assuming latitude and longitude in schema are strings, convert if numbers are passed
      if (huntingReportData.latitude !== undefined) {
          valuesToUpdate.latitude = huntingReportData.latitude !== null ? String(huntingReportData.latitude) : null;
      }
      if (huntingReportData.longitude !== undefined) {
          valuesToUpdate.longitude = huntingReportData.longitude !== null ? String(huntingReportData.longitude) : null;
      }

      // Remove updatedAt as it's handled by the DB on update
      delete valuesToUpdate.updatedAt;
      valuesToUpdate.version = sql`COALESCE(${huntingReports.version}, 1) + 1`;

      const whereCond =
        typeof expectedVersion === 'number' && Number.isInteger(expectedVersion)
          ? and(eq(huntingReports.id, id), eq(huntingReports.version, expectedVersion))
          : eq(huntingReports.id, id);

      const result = await db.update(huntingReports)
        .set(valuesToUpdate)
        .where(whereCond)
        .returning();
      return result[0];
    }

    async deleteHuntingReport(id: number): Promise<boolean> {
      // Vérifier d'abord si le rapport a des espèces chassées associées
      const huntedSpeciesForReport = await this.getHuntedSpeciesByReportId(id);
      if (huntedSpeciesForReport.length > 0) {
        // Supprimer d'abord toutes les espèces chassées
        for (const species of huntedSpeciesForReport) {
          await db.delete(huntedSpecies).where(eq(huntedSpecies.id, species.id));
        }
      }

      const result = await db.delete(huntingReports).where(eq(huntingReports.id, id)).returning();
      return result.length > 0;
    }

    // Hunted species operations
    async getHuntedSpecies(id: number): Promise<HuntedSpecies | undefined> {
      const result = await db.select().from(huntedSpecies).where(eq(huntedSpecies.id, id));
      return result[0];
    }

    async getHuntedSpeciesByReportId(reportId: number): Promise<HuntedSpecies[]> {
      return await db.select().from(huntedSpecies).where(eq(huntedSpecies.reportId, reportId));
    }

    async getAllHuntedSpecies(): Promise<HuntedSpecies[]> {
      return await db.select().from(huntedSpecies);
    }

    async createHuntedSpecies(huntedSpeciesData: InsertHuntedSpecies): Promise<HuntedSpecies> {
      const result = await db.insert(huntedSpecies).values(huntedSpeciesData).returning();
      return result[0];
    }

    async updateHuntedSpecies(id: number, huntedSpeciesData: Partial<InsertHuntedSpecies>): Promise<HuntedSpecies | undefined> {
      const result = await db.update(huntedSpecies)
        .set(huntedSpeciesData)
        .where(eq(huntedSpecies.id, id))
        .returning();
      return result[0];
    }

    async deleteHuntedSpecies(id: number): Promise<boolean> {
      const result = await db.delete(huntedSpecies).where(eq(huntedSpecies.id, id)).returning();
      return result.length > 0;
    }

    // History operations
    async getHistory(id: number): Promise<History | undefined> {
      const result = await db.select().from(history).where(eq(history.id, id));
      return result[0];
    }

    async getHistoryByEntityId(entityId: number, entityType: string): Promise<History[]> {
      return await db.select()
        .from(history)
        .where(
          and(
            eq(history.entityId, entityId),
            eq(history.entityType, entityType)
          )
        )
        .orderBy(desc(history.createdAt));
    }

    async getAllHistory(): Promise<History[]> {
      return await db.select().from(history).orderBy(desc(history.createdAt));
    }

    async createHistory(insertHistory: InsertHistory): Promise<History> {
      const result = await db.insert(history).values(insertHistory).returning();
      return result[0];
    }

    async clearHistory(): Promise<void> {
      // Supprimer tous les enregistrements d'historique sauf le dernier pour garder une trace de la suppression
      const latestHistoryEntry = await db
        .select()
        .from(history)
        .orderBy(desc(history.id))
        .limit(1);

      if (latestHistoryEntry.length > 0) {
        const latestId = latestHistoryEntry[0].id;
        await db.delete(history).where(lt(history.id, latestId));
      } else {
        // Si aucun historique n'existe encore, il n'y a rien à effacer
        return;
      }
    }

    async clearRevenues(): Promise<void> {
      // Mettre à zéro les revenus en réinitialisant les prix des permis et taxes sans les supprimer
      // Utiliser sql de drizzle-orm pour s'assurer d'avoir le bon type
      await db.update(permits).set({ price: sql`0` });
      await db.update(taxes).set({ amount: sql`0` });
    }

    // Weapon operations
    async getWeaponTypes(): Promise<{ id: number; name: string }[]> {
      // Migration Prisma -> Drizzle: on s'appuie sur l'enum métier défini dans le schéma
      // Les valeurs officielles: 'fusil', 'carabine', 'arbalete', 'arc', 'lance-pierre', 'autre'
      const types = ['fusil', 'carabine', 'arbalete', 'arc', 'lance-pierre', 'autre'];
      return types.map((name, idx) => ({ id: idx + 1, name }));
    }

    async getWeaponBrands(): Promise<string[]> {
      // DISTINCT via Drizzle (SQL brut pour la simplicité et la compatibilité)
      const rows = await db.execute(sqlRaw`SELECT DISTINCT weapon_brand FROM hunters WHERE weapon_brand IS NOT NULL AND weapon_brand <> '' ORDER BY weapon_brand ASC`);
      const arr = Array.isArray(rows) ? (rows as any[]) : [];
      return arr.map(r => r.weapon_brand).filter((b: any) => typeof b === 'string' && b.trim().length > 0);
    }

    async getWeaponCalibers(): Promise<string[]> {
      const rows = await db.execute(sqlRaw`SELECT DISTINCT weapon_caliber FROM hunters WHERE weapon_caliber IS NOT NULL AND weapon_caliber <> '' ORDER BY weapon_caliber ASC`);
      const arr = Array.isArray(rows) ? (rows as any[]) : [];
      return arr.map(r => r.weapon_caliber).filter((c: any) => typeof c === 'string' && c.trim().length > 0);
    }

    // Settings operations
    async getHuntingCampaignSettings(): Promise<{
      startDate: string;
      endDate: string;
      year: string;
      isActive?: boolean;
    } | undefined> {
      try {
        // Récupérer la dernière campagne configurée (la plus récente)
        const campaigns = await db.select().from(huntingCampaigns)
          .orderBy(desc(huntingCampaigns.id))
          .limit(1);

        // Si aucune campagne n'est configurée, retourner des paramètres par défaut cohérents
        if (campaigns.length === 0) {
          const currentYear = new Date().getFullYear();

          return {
            startDate: `${currentYear}-11-15`,
            endDate: `${currentYear + 1}-04-30`,
            year: `${currentYear}-${currentYear + 1}`,
            isActive: this.isCampaignActive(`${currentYear}-11-15`, `${currentYear + 1}-04-30`)
          };
        }

        const campaign = campaigns[0];

        // Formater les dates au format YYYY-MM-DD
        const formattedStartDate = isDateObject(campaign.startDate)
          ? campaign.startDate.toISOString().split('T')[0]
          : typeof campaign.startDate === 'string'
            ? campaign.startDate
            : new Date(campaign.startDate as any).toISOString().split('T')[0];

        const formattedEndDate = isDateObject(campaign.endDate)
          ? campaign.endDate.toISOString().split('T')[0]
          : typeof campaign.endDate === 'string'
            ? campaign.endDate
            : new Date(campaign.endDate as any).toISOString().split('T')[0];

        return {
          startDate: formattedStartDate,
          endDate: formattedEndDate,
          year: campaign.year,
          isActive: campaign.isActive
        };
      } catch (error) {
        console.error("Erreur lors de la récupération des paramètres de campagne:", error);
        return undefined;
      }
    }

    async saveHuntingCampaignSettings(settings: {
      startDate: string;
      endDate: string;
      year: string;
      isActive?: boolean;
    }): Promise<{
      startDate: string;
      endDate: string;
      year: string;
      isActive?: boolean;
    }> {
      try {
        console.log("Sauvegarde des paramètres de campagne:", settings);

        // Mettre à jour l'état actif de la campagne si non fourni
        if (settings.isActive === undefined) {
          settings.isActive = this.isCampaignActive(settings.startDate, settings.endDate);
        }

        // Convertir les dates au format YYYY-MM-DD attendu par PostgreSQL pour les colonnes de type date
        // On utilise des strings au lieu d'objets Date pour éviter les erreurs de sérialisation
        const startDateFormatted = new Date(settings.startDate).toISOString().split('T')[0];
        const endDateFormatted = new Date(settings.endDate).toISOString().split('T')[0];

        console.log("Conversion des dates:", {
          startDate: settings.startDate,
          startDateFormatted,
          endDate: settings.endDate,
          endDateFormatted
        });

        // Créer une nouvelle configuration de campagne
        const result = await db.insert(huntingCampaigns).values({
          startDate: startDateFormatted,
          endDate: endDateFormatted,
          year: settings.year,
          isActive: settings.isActive
        }).returning();

        const campaign = result[0];

        // Formater les dates pour les renvoyer au format YYYY-MM-DD
        const formattedStartDate = isDateObject(campaign.startDate)
          ? campaign.startDate.toISOString().split('T')[0]
          : typeof campaign.startDate === 'string'
            ? campaign.startDate
            : new Date(campaign.startDate as any).toISOString().split('T')[0];

        const formattedEndDate = isDateObject(campaign.endDate)
          ? campaign.endDate.toISOString().split('T')[0]
          : typeof campaign.endDate === 'string'
            ? campaign.endDate
            : new Date(campaign.endDate as any).toISOString().split('T')[0];

        return {
          startDate: formattedStartDate,
          endDate: formattedEndDate,
          year: campaign.year,
          isActive: campaign.isActive
        };
      } catch (error) {
        console.error("Erreur lors de la sauvegarde des paramètres de campagne:", error);
        throw new Error("Échec de la sauvegarde des paramètres de campagne");
      }
    }

    private isCampaignActive(startDateStr: string, endDateStr: string): boolean {
      const today = new Date();
      const startDate = new Date(startDateStr);
      const endDate = new Date(endDateStr);

      return today >= startDate && today <= endDate;
    }

    // Stats operations
    async getStats(): Promise<{
      hunterCount: number;
      activePermitCount: number;
      expiredPermitCount: number;
      taxCount: number;
      revenue: number;
    }> {
      const today = new Date().toISOString().split('T')[0]; // Format as YYYY-MM-DD

      // Get hunter count
      const hunterResult = await db.select({ count: count() }).from(hunters);
      const hunterCount = Number(hunterResult[0]?.count || 0);

      // Get active permit count
      const activePermitResult = await db.select({ count: count() })
        .from(permits)
        .where(
          and(
            eq(permits.status, 'active'),
            gte(permits.expiryDate, today)
          )
        );
      const activePermitCount = Number(activePermitResult[0]?.count || 0);

      // Get expired permit count
      const expiredPermitResult = await db.select({ count: count() })
        .from(permits)
        .where(
          and(
            eq(permits.status, 'expired')
          )
        );
      const statusExpiredCount = Number(expiredPermitResult[0]?.count || 0);

      const dateExpiredResult = await db.select({ count: count() })
        .from(permits)
        .where(
          and(
            lt(permits.expiryDate, today)
          )
        );
      const dateExpiredCount = Number(dateExpiredResult[0]?.count || 0);

      const expiredPermitCount = statusExpiredCount + dateExpiredCount;

      // Get tax count
      const taxResult = await db.select({ count: count() }).from(taxes);
      const taxCount = Number(taxResult[0]?.count || 0);

      // Calculate revenue
      const permitRevenueResult = await db.select({
        sum: sql<number>`sum(${permits.price})`
      }).from(permits);
      const permitRevenue = Number(permitRevenueResult[0]?.sum || 0);

      const taxRevenueResult = await db.select({
        sum: sql<number>`sum(${taxes.amount})`
      }).from(taxes);
      const taxRevenue = Number(taxRevenueResult[0]?.sum || 0);

      const revenue = permitRevenue + taxRevenue;

      return {
        hunterCount,
        activePermitCount,
        expiredPermitCount,
        taxCount,
        revenue,
      };
    }

    async getPermitsByMonth(): Promise<{
      month: string;
      count: number;
    }[]> {
      // Récupérer les permis pour les 12 derniers mois
      const today = new Date();
      const oneYearAgo = new Date(today);
      oneYearAgo.setFullYear(today.getFullYear() - 1);

      try {
        const results = await db.select({
          month: sql<string>`to_char(date_trunc('month', ${permits.createdAt}), 'YYYY-MM-DD')`,
          count: count(),
        })
        .from(permits)
        .groupBy(sql`to_char(date_trunc('month', ${permits.createdAt}), 'YYYY-MM-DD')`)
        .orderBy(sql`to_char(date_trunc('month', ${permits.createdAt}), 'YYYY-MM-DD')`);

        // Retourner les données au format simple que le front-end va formater
        return results.map(item => ({
          month: item.month,
          count: Number(item.count),
        }));
      } catch (error) {
        console.error("Erreur dans getPermitsByMonth:", error);
        return [];
      }
    }

    async getRevenueByType(): Promise<{
      name: string;
      value: number;
    }[]> {
      // Récupérer les revenus par type de permis
      const permitRevenue = await db.select({
        type: permits.type,
        revenue: sql<number>`sum(${permits.price})`
      })
      .from(permits)
      .groupBy(permits.type);

      // Récupérer le revenu total des taxes
      const taxRevenue = await db.select({
        revenue: sql<number>`sum(${taxes.amount})`
      })
      .from(taxes);

      const taxTotal = Number(taxRevenue[0]?.revenue || 0);

      // Formatter les données pour le graphique
      const formattedPermitRevenue = permitRevenue.map(item => ({
        name: item.type || "Inconnu",
        value: Number(item.revenue || 0)
      }));

      // Ajouter les taxes comme catégorie séparée
      if (taxTotal > 0) {
        formattedPermitRevenue.push({
          name: "Taxes d'abattage",
          value: taxTotal
        });
      }

      return formattedPermitRevenue;
    }

    async getTaxDistribution(): Promise<{
      name: string;
      count: number;
      amount: number;
    }[]> {
      // Calculer la répartition des taxes d'abattage (interne/externe)
      const internalTaxes = await db.select({
        count: count(),
        amount: sql<number>`sum(${taxes.amount})`
      })
      .from(taxes)
      .where(
        and(
          sql`${taxes.permitId} IS NOT NULL`,
          sql`${taxes.externalHunterName} IS NULL`
        )
      );

      const externalTaxes = await db.select({
        count: count(),
        amount: sql<number>`sum(${taxes.amount})`
      })
      .from(taxes)
      .where(sql`${taxes.externalHunterName} IS NOT NULL`);

      const result = [
        {
          name: "Taxes internes (chasseurs avec permis)",
          count: Number(internalTaxes[0]?.count || 0),
          amount: Number(internalTaxes[0]?.amount || 0)
        },
        {
          name: "Taxes externes (chasseurs sans permis)",
          count: Number(externalTaxes[0]?.count || 0),
          amount: Number(externalTaxes[0]?.amount || 0)
        }
      ];

      return result;
    }

    // Hunting Guide operations
    async getHuntingGuide(id: number): Promise<HuntingGuide | undefined> {
      const result = await db.select().from(huntingGuides).where(eq(huntingGuides.id, id));
      return result[0];
    }

    async getHuntingGuideByIdNumber(idNumber: string): Promise<HuntingGuide | undefined> {
      const result = await db.select().from(huntingGuides).where(eq(huntingGuides.idNumber, idNumber));
      return result[0];
    }

    async getAllHuntingGuides(): Promise<HuntingGuide[]> {
      return await db.select().from(huntingGuides);
    }

    async getHuntingGuidesByRegion(region: string): Promise<HuntingGuide[]> {
      return await db.select().from(huntingGuides).where(eq(huntingGuides.region, region));
    }

    async getHuntingGuidesByZone(zone: string): Promise<HuntingGuide[]> {
      // Backward-compat API: method name kept, but filter against 'departement'
      return await db.select().from(huntingGuides).where(eq(huntingGuides.departement, zone));
    }

    async createHuntingGuide(guide: InsertHuntingGuide): Promise<HuntingGuide> {
      const result = await db.insert(huntingGuides).values(guide).returning();
      return result[0];
    }

    async updateHuntingGuide(id: number, guide: Partial<InsertHuntingGuide>): Promise<HuntingGuide | undefined> {
      const result = await db.update(huntingGuides)
        .set(guide)
        .where(eq(huntingGuides.id, id))
        .returning();
      return result[0];
    }

    async deleteHuntingGuide(id: number): Promise<boolean> {
      try {
        const result = await db.delete(huntingGuides)
          .where(eq(huntingGuides.id, id))
          .returning();
        return result.length > 0;
      } catch (error) {
        console.error("Erreur lors de la suppression du guide de chasse:", error);
        return false;
      }
    }

    async deleteAllHuntingGuides(): Promise<number> {
      try {
        // Récupérer les IDs utilisateur des guides de chasse
        const guides = await this.getAllHuntingGuides();
        const userIds = guides.filter(g => g.userId).map(g => g.userId) as number[];

        console.log(`Tentative de suppression de tous les guides de chasse. ${guides.length} guides trouvés.`);
        console.log(`${userIds.length} comptes utilisateurs associés à supprimer.`);

        // Supprimer les comptes utilisateur associés s'ils existent
        let deletedUsersCount = 0;
        if (userIds.length > 0) {
          for (const userId of userIds) {
            const result = await this.deleteUser(userId);
            if (result) {
              deletedUsersCount++;
            }
          }
          console.log(`${deletedUsersCount} comptes utilisateur de guides supprimés.`);
        }

        // Supprimer tous les guides de chasse
        const result = await db.delete(huntingGuides).returning();
        console.log(`${result.length} guides de chasse supprimés.`);

        return result.length;
      } catch (error) {
        console.error("Erreur lors de la suppression de tous les guides de chasse:", error);
        return 0;
      }
    }

    // Méthodes pour les associations guide-chasseur
    async getGuideHunterAssociations(guideId: number): Promise<GuideHunterAssociation[]> {
      return await db.select().from(guideHunterAssociations)
        .where(eq(guideHunterAssociations.guideId, guideId));
    }

    // Méthodes pour l'ID sequencing (numérotation sans sauts)
    async getNextAvailableId(table: string): Promise<number> {
      try {
        // Obtenir le plus grand ID actuel
        const result = await db.execute(sql`SELECT MAX(id) as max_id FROM ${sql.identifier(table)}`);

        const rows = result as unknown as { rows: Array<{ max_id: number | null }> };
        const maxId = rows.rows && rows.rows.length > 0 ? (rows.rows[0].max_id || 0) : 0;

        // Le prochain ID disponible est le premier ID non utilisé à partir de 1
        // Si aucun enregistrement n'existe, commencer à 1
        if (maxId === 0) {
          return 1;
        }

        // Vérifier s'il y a des "trous" dans la séquence d'IDs avec une approche récursive
        // qui est plus robuste et peut gérer de grandes plages d'IDs
        const missingIdQuery = sql`
          WITH RECURSIVE seq(id) AS (
            SELECT 1
            UNION ALL
            SELECT id + 1 FROM seq WHERE id < ${maxId}
          )
          SELECT MIN(seq.id) as next_id
          FROM seq
          LEFT JOIN ${sql.identifier(table)} t ON seq.id = t.id
          WHERE t.id IS NULL
          LIMIT 1;
        `;

        const missingIdResult = await db.execute(missingIdQuery);
        const missingIdRows = missingIdResult as unknown as { rows: Array<{ next_id: number | null }> };
        const nextId = missingIdRows.rows && missingIdRows.rows.length > 0 ? missingIdRows.rows[0].next_id : null;

        // Si un ID manquant est trouvé, l'utiliser, sinon maxId + 1
        return nextId ? Number(nextId) : maxId + 1;
      } catch (error) {
        console.error(`Erreur lors de la récupération du prochain ID pour ${table}:`, error);
        // En cas d'erreur, par défaut, retourner 1
        return 1;
      }
    }

    async resequenceIds(table: string): Promise<void> {
      try {
        // Créer une table temporaire avec des IDs réordonnés
        await db.execute(sql`
          CREATE TEMPORARY TABLE tmp_resequence AS
          SELECT id as old_id, ROW_NUMBER() OVER (ORDER BY id) as new_id
          FROM ${sql.identifier(table)}
        `);

        // Mettre à jour la table principale avec les nouveaux IDs
        await db.execute(sql`
          UPDATE ${sql.identifier(table)} t
          SET id = tmp.new_id
          FROM tmp_resequence tmp
          WHERE t.id = tmp.old_id
        `);

        // Modifier la séquence d'auto-incrémentation
        await db.execute(sql`
          SELECT setval(pg_get_serial_sequence('${sql.raw(table)}', 'id'),
                        (SELECT MAX(id) FROM ${sql.identifier(table)}), true)
        `);

        // Supprimer la table temporaire
        await db.execute(sql`DROP TABLE tmp_resequence`);

        console.log(`Table ${table} réorganisée avec succès.`);
      } catch (error) {
        console.error(`Erreur lors de la réorganisation des IDs pour ${table}:`, error);
        throw error;
      }
    }

    // Méthodes pour les messages
    async getMessage(id: number): Promise<Message | undefined> {
      const result = await db.select().from(messages).where(eq(messages.id, id));
      return result[0];
    }

    async getMessageWithSender(id: number): Promise<MessageWithSender | undefined> {
      const result = await db.select().from(messages).where(eq(messages.id, id));
      if (!result[0]) return undefined;

      const message = result[0];
      const senderResult = await db.select().from(users).where(eq(users.id, message.senderId));
      if (!senderResult[0]) return undefined;

      const sender = senderResult[0];
      return {
        ...message,
        sender: {
          id: sender.id,
          username: sender.username,
          firstName: sender.firstName || undefined,
          lastName: sender.lastName || undefined,
          role: sender.role
        }
      };
    }

    async getMessagesBySender(
      senderId: number,
      domaineId?: number | null,
      pagination?: { limit?: number | null; offset?: number }
    ): Promise<Message[]> {
      const conditions = [
        eq(messages.senderId, senderId),
        isNull(messages.deletedAtSender) // Aligné avec le schéma (deletedAtSender)
      ];
      // Pour les messages individuels (directs/internes), on ne filtre pas par domaineId
      // afin que les utilisateurs reçoivent leurs messages quel que soit l'APK ou le domaine de connexion.

      // Filtrer les messages dont le destinataire n'existe plus (utilisateur supprimé)
      let query: any = db.select({ message: messages })
        .from(messages)
        .innerJoin(users, eq(users.id, messages.recipientId))
        .where(and(...conditions))
        .orderBy(desc(messages.createdAt));

      if (pagination?.limit && pagination.limit > 0) {
        query = query.limit(pagination.limit);
        if (pagination.offset && pagination.offset > 0) {
          query = query.offset(pagination.offset);
        }
      }

      return await query.then((rows: any[]) => rows.map(r => r.message));
    }

    async getMessagesByRecipient(
      recipientId: number,
      domaineId?: number | null,
      pagination?: { limit?: number | null; offset?: number }
    ): Promise<Message[]> {
      const conditions = [
        eq(messages.recipientId, recipientId),
        isNull(messages.deletedAt) // Aligné avec le schéma (deletedAt)
      ];
      // Pour les messages individuels (directs/internes), on ne filtre pas par domaineId
      // afin que les utilisateurs reçoivent leurs messages quel que soit l'APK ou le domaine de connexion.

      // Filtrer les messages dont l'expéditeur n'existe plus (utilisateur supprimé)
      let query: any = db.select({ message: messages })
        .from(messages)
        .innerJoin(users, eq(users.id, messages.senderId))
        .where(and(...conditions))
        .orderBy(desc(messages.createdAt));

      if (pagination?.limit && pagination.limit > 0) {
        query = query.limit(pagination.limit);
        if (pagination.offset && pagination.offset > 0) {
          query = query.offset(pagination.offset);
        }
      }

      return await query.then((rows: any[]) => rows.map(r => r.message));
    }

    async getMessagesByParent(parentMessageId: number): Promise<Message[]> {
      return await db.select().from(messages)
        .where(eq(messages.parentMessageId, parentMessageId))
        .orderBy(desc(messages.createdAt));
    }

    async getMessagesByParentIds(parentMessageIds: number[]): Promise<Message[]> {
      const uniqueIds = Array.from(new Set(parentMessageIds.filter((id) => Number.isFinite(id) && id > 0)));
      if (uniqueIds.length === 0) return [];
      return await db.select().from(messages)
        .where(inArray(messages.parentMessageId, uniqueIds))
        .orderBy(desc(messages.createdAt));
    }

    async getMessageThreads(userId: number): Promise<MessageWithSender[]> {
      // Récupérer tous les messages (envoyés ou reçus) par l'utilisateur qui sont des "parents" (pas de parentMessageId)
      // ou qui sont les premiers messages d'une conversation
      const sentMessages = await db.select().from(messages)
        .where(
          and(
            eq(messages.senderId, userId),
            sql`${messages.deletedAtSender} IS NULL`,
            sql`${messages.parentMessageId} IS NULL`
          )
        );

      const receivedMessages = await db.select().from(messages)
        .where(
          and(
            eq(messages.recipientId, userId),
            sql`${messages.deletedAt} IS NULL`,
            sql`${messages.parentMessageId} IS NULL`
          )
        );

      const allMessages = [...sentMessages, ...receivedMessages];

      // Récupérer les informations sur les expéditeurs
      const messageWithSenders: MessageWithSender[] = await Promise.all(
        allMessages.map(async (message) => {
          const senderResult = await db.select().from(users).where(eq(users.id, message.senderId));
          const sender = senderResult[0];

          return {
            ...message,
            sender: {
              id: sender.id,
              username: sender.username,
              firstName: sender.firstName || undefined,
              lastName: sender.lastName || undefined,
              role: sender.role
            }
          };
        })
      );

      // Trier par date de création (plus récent en premier)
      return messageWithSenders.sort((a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    }

    async getMessageThread(parentMessageId: number): Promise<MessageWithSender[]> {
      // Récupérer le message parent
      const parentMessage = await this.getMessageWithSender(parentMessageId);
      if (!parentMessage) return [];

      // Récupérer tous les messages de la conversation
      const threadMessages = await db.select().from(messages)
        .where(
          or(
            eq(messages.id, parentMessageId),
            eq(messages.parentMessageId, parentMessageId)
          )
        )
        .orderBy(desc(messages.createdAt));

      // Récupérer les informations sur les expéditeurs
      const messageWithSenders: MessageWithSender[] = await Promise.all(
        threadMessages.map(async (message) => {
          const senderResult = await db.select().from(users).where(eq(users.id, message.senderId));
          const sender = senderResult[0];

          return {
            ...message,
            sender: {
              id: sender.id,
              username: sender.username,
              firstName: sender.firstName || undefined,
              lastName: sender.lastName || undefined,
              role: sender.role
            }
          };
        })
      );

      return messageWithSenders;
    }

    async addMessageRecipients(messageId: number, recipientIds: number[]): Promise<Message[]> {
      if (!Array.isArray(recipientIds) || recipientIds.length === 0) {
        throw new Error('Aucun destinataire fourni');
      }

      // Récupérer le message original pour cloner les champs nécessaires
      const original = await db.select().from(messages).where(eq(messages.id, messageId));
      if (!original[0]) {
        throw new Error('Message original introuvable');
      }
      const base = original[0];
      const insertValues = recipientIds.map(rid => ({
        senderId: base.senderId,
        recipientId: rid,
        content: (base as any).content,
        type: (base as any).type,
        subject: (base as any).subject ?? null,
        parentMessageId: base.parentMessageId ?? base.id,
      }));
      const recipients = await db.insert(messages)
        .values(insertValues as InsertMessage[])
        .returning();
      return recipients;
    }

    async createMessage(data: InsertMessage): Promise<Message> {
      const valuesToInsert: Partial<InsertMessage> = {
        senderId: data.senderId,
        recipientId: data.recipientId,
        content: (data as any).content ?? (data as any).body,
        type: (data as any).type ?? (data as any).messageType,
        ...(data.subject && { subject: data.subject }),
        ...(data.parentMessageId && { parentMessageId: data.parentMessageId }),
        ...(data.attachmentPath && { attachmentPath: data.attachmentPath }),
        ...(data.attachmentName && { attachmentName: data.attachmentName }),
        ...(data.attachmentMime && { attachmentMime: data.attachmentMime }),
        ...(data.attachmentSize && { attachmentSize: data.attachmentSize }),
        ...(data.domaineId && { domaineId: data.domaineId }),
      };
      const [newMessage] = await db.insert(messages).values(valuesToInsert as InsertMessage).returning();
      if (!newMessage) {
        throw new Error('La création du message a échoué, aucun enregistrement retourné.');
      }
      return newMessage;
    }

    async markMessageAsRead(id: number): Promise<Message | undefined> {
      const result = await db.update(messages)
        .set({ isRead: true } as any)
        .where(eq(messages.id, id))
        .returning();
      return result[0];
    }

    async markMessageAsDeleted(id: number, bySender: boolean): Promise<Message | undefined> {
      const updateData = bySender
        ? { deletedAtSender: new Date() }
        : { deletedAt: new Date() };

      const result = await db.update(messages)
        .set(updateData)
        .where(eq(messages.id, id))
        .returning();
      return result[0];
    }

    async markMessageDeletedBySender(id: number, userId: number): Promise<Message | undefined> {
      const result = await db.update(messages)
        .set({ deletedAtSender: new Date() } as any)
        .where(and(eq(messages.id, id), eq(messages.senderId, userId)))
        .returning();
      return result[0];
    }

    async markMessageDeletedForRecipient(id: number, userId: number): Promise<Message | undefined> {
      const result = await db.update(messages)
        .set({ deletedAt: new Date() } as any)
        .where(and(eq(messages.id, id), eq(messages.recipientId, userId)))
        .returning();
      return result[0];
    }

    async deleteMessage(id: number): Promise<boolean> {
      const result = await db.delete(messages)
        .where(eq(messages.id, id))
        .returning();
      return result.length > 0;
    }

    async countUnreadMessages(userId: number, domaineId?: number | null): Promise<{ individual: number; group: number }> {
      try {
        // 1. Compter les messages individuels non lus
        const individualConditions = [
          eq(messages.recipientId, userId),
          eq(messages.isRead, false),
          isNull(messages.deletedAt)
        ];
        // Pour les messages individuels, on ne filtre pas par domaineId

        const [individualResult] = await db.select({ value: count() })
          .from(messages)
          .innerJoin(users, eq(users.id, messages.senderId)) // Filter out messages from deleted senders
          .where(and(...individualConditions));

        // 2. Compter les messages de groupe non lus
        // Puisque les messages de groupe sont maintenant directement insérés dans la table des messages individuels de chaque destinataire au moment de l'envoi, le compteur de groupe dynamique vaut toujours 0.
        return {
          individual: Number(individualResult?.value || 0),
          group: 0
        };
      } catch (error) {
        console.error("Erreur lors du comptage des messages non lus:", error);
        return { individual: 0, group: 0 };
      }
    }

      // Méthodes pour les messages groupés
      async getGroupMessage(id: number): Promise<GroupMessage | undefined> {
      const rows = await db
        .select()
        .from(groupMessages)
        .where(eq(groupMessages.id, id))
        .limit(1);
      return rows[0] as GroupMessage | undefined;
    }

    async getGroupMessageWithSender(id: number): Promise<GroupMessageWithSender | undefined> {
      const rows = await db
        .select({
          msg: groupMessages,
          senderId: users.id,
          senderUsername: users.username,
          senderFirstName: users.firstName,
          senderLastName: users.lastName,
          senderRole: users.role,
        })
        .from(groupMessages)
        .leftJoin(users, eq(groupMessages.senderId, users.id))
        .where(eq(groupMessages.id, id))
        .limit(1);
      const r = rows[0];
      if (!r) return undefined;
      return {
        id: r.msg.id,
        senderId: r.msg.senderId,
        targetRole: r.msg.targetRole,
        targetRegion: r.msg.targetRegion,
        subject: r.msg.subject,
        content: r.msg.content,
        type: r.msg.type as any,
        createdAt: r.msg.createdAt,
        sender: {
          id: r.senderId!,
          username: r.senderUsername!,
          firstName: r.senderFirstName || undefined,
          lastName: r.senderLastName || undefined,
          role: r.senderRole as any,
        },
      } as GroupMessageWithSender;
    }

    async getGroupMessagesByRole(role: string, region?: string): Promise<GroupMessageWithSender[]> {
      const rows = await db
        .select({
          msg: groupMessages,
          senderId: users.id,
          senderUsername: users.username,
          senderFirstName: users.firstName,
          senderLastName: users.lastName,
          senderRole: users.role,
        })
        .from(groupMessages)
        .leftJoin(users, eq(groupMessages.senderId, users.id))
        .where(
          region
            ? and(eq(groupMessages.targetRole, role), eq(groupMessages.targetRegion, region))
            : eq(groupMessages.targetRole, role)
        )
        .orderBy(desc(groupMessages.createdAt));
      return rows.map(r => ({
        id: r.msg.id,
        senderId: r.msg.senderId,
        targetRole: r.msg.targetRole,
        targetRegion: r.msg.targetRegion,
        subject: r.msg.subject,
        content: r.msg.content,
        type: r.msg.type as any,
        domaineId: r.msg.domaineId,
        attachmentPath: r.msg.attachmentPath,
        attachmentName: r.msg.attachmentName,
        attachmentMime: r.msg.attachmentMime,
        attachmentSize: r.msg.attachmentSize,
        createdAt: r.msg.createdAt,
        updatedAt: r.msg.updatedAt,
        sender: {
          id: r.senderId!,
          username: r.senderUsername!,
          firstName: r.senderFirstName || undefined,
          lastName: r.senderLastName || undefined,
          role: r.senderRole as any,
        },
      }));
    }

    async getGroupMessagesByUser(userId: number, domaineId?: number | null): Promise<GroupMessageWithSender[]> {
      // Les messages de groupe sont maintenant distribués individuellement lors de l'envoi, donc on retourne un tableau vide
      return [];
    }

    async getGroupMessagesBySender(senderId: number, domaineId?: number | null): Promise<GroupMessage[]> {
      const conditions = [eq(groupMessages.senderId, senderId)];
      if (domaineId === null) {
        conditions.push(isNull(groupMessages.domaineId));
      } else if (domaineId !== undefined) {
        conditions.push(eq(groupMessages.domaineId, domaineId));
      }
      // Join groupMessageReads to exclude messages soft-deleted by the sender
      const rows = await db
        .select({ msg: groupMessages, readIsDeleted: groupMessageReads.isDeleted })
        .from(groupMessages)
        .leftJoin(
          groupMessageReads,
          and(eq(groupMessageReads.messageId, groupMessages.id), eq(groupMessageReads.userId, senderId))
        )
        .where(and(...conditions))
        .orderBy(desc(groupMessages.createdAt));
      // Exclude rows where sender explicitly deleted
      return rows
        .filter(r => !r.readIsDeleted)
        .map(r => r.msg);
    }

    async getGroupReadsWithUsers(messageId: number): Promise<any[]> {
      return await db.select({
        id: groupMessageReads.id,
        messageId: groupMessageReads.messageId,
        userId: groupMessageReads.userId,
        isRead: groupMessageReads.isRead,
        isDeleted: groupMessageReads.isDeleted,
        readAt: groupMessageReads.readAt,
        firstName: users.firstName,
        lastName: users.lastName,
        username: users.username,
        role: users.role,
        region: users.region,
        departement: users.departement,
        matricule: users.matricule
      })
      .from(groupMessageReads)
      .innerJoin(users, eq(groupMessageReads.userId, users.id))
      .where(eq(groupMessageReads.messageId, messageId));
    }

    async getGroupReadsWithUsersByMessageIds(messageIds: number[]): Promise<any[]> {
      const uniqueIds = Array.from(new Set(messageIds.filter((id) => Number.isFinite(id) && id > 0)));
      if (uniqueIds.length === 0) return [];
      return await db.select({
        id: groupMessageReads.id,
        messageId: groupMessageReads.messageId,
        userId: groupMessageReads.userId,
        isRead: groupMessageReads.isRead,
        isDeleted: groupMessageReads.isDeleted,
        readAt: groupMessageReads.readAt,
        firstName: users.firstName,
        lastName: users.lastName,
        username: users.username,
        role: users.role,
        region: users.region,
        departement: users.departement,
        matricule: users.matricule
      })
      .from(groupMessageReads)
      .innerJoin(users, eq(groupMessageReads.userId, users.id))
      .where(inArray(groupMessageReads.messageId, uniqueIds));
    }

    async createGroupMessage(message: any): Promise<any> {
      const values = {
        senderId: message.senderId,
        subject: message.subject ?? null,
        content: message.content,
        type: message.type,
        targetRole: message.targetRole,
        targetRegion: message.targetRegion ?? null,
        ...(message.attachmentPath && { attachmentPath: message.attachmentPath }),
        ...(message.attachmentName && { attachmentName: message.attachmentName }),
        ...(message.attachmentMime && { attachmentMime: message.attachmentMime }),
        ...(message.attachmentSize && { attachmentSize: message.attachmentSize }),
        ...(message.domaineId && { domaineId: message.domaineId }),
      } as any;
      const result = await db.insert(groupMessages).values(values).returning();
      return result[0];
    }

    async markGroupMessageAsRead(messageId: number, userId: number): Promise<GroupMessageRead> {
      // Upsert (update if exists, else create)
      const existing = await db
        .select()
        .from(groupMessageReads)
        .where(and(eq(groupMessageReads.messageId, messageId), eq(groupMessageReads.userId, userId)))
        .limit(1);
      let read;
      if (existing.length > 0) {
        const updated = await db
          .update(groupMessageReads)
          .set({ isRead: true } as any)
          .where(eq(groupMessageReads.id, existing[0].id))
          .returning();
        read = updated[0];
      } else {
        const created = await db
          .insert(groupMessageReads)
          .values({ messageId, userId, isRead: true, isDeleted: false } as any)
          .returning();
        read = created[0];
      }
      return read as GroupMessageRead;
    }

    async markGroupMessageAsDeleted(messageId: number, userId: number): Promise<GroupMessageRead> {
      // Upsert (update if exists, else create)
      const existing = await db
        .select()
        .from(groupMessageReads)
        .where(and(eq(groupMessageReads.messageId, messageId), eq(groupMessageReads.userId, userId)))
        .limit(1);
      let read;
      if (existing.length > 0) {
        const updated = await db
          .update(groupMessageReads)
          .set({ isDeleted: true, isRead: true } as any)
          .where(eq(groupMessageReads.id, existing[0].id))
          .returning();
        read = updated[0];
      } else {
        const created = await db
          .insert(groupMessageReads)
          .values({ messageId, userId, isRead: true, isDeleted: true } as any)
          .returning();
        read = created[0];
      }
      return read as GroupMessageRead;
    }


    async getGuideHunterAssociationsWithHunters(guideId: number): Promise<(GuideHunterAssociation & { hunter: Hunter })[]> {
      const results = await db.select({
        association: guideHunterAssociations,
        hunter: hunters
      })
      .from(guideHunterAssociations)
      .innerJoin(hunters, eq(guideHunterAssociations.hunterId, hunters.id))
      .where(eq(guideHunterAssociations.guideId, guideId));

      return results.map(result => ({
        ...result.association,
        hunter: result.hunter
      }));
    }

    async getUsersByIds(ids: number[]): Promise<User[]> {
      if (!ids || ids.length === 0) return [];
      return await db.select().from(users).where(inArray(users.id, ids));
    }

    async getGuidesByHunter(hunterId: number): Promise<HuntingGuide[]> {
      const results = await db.select({
        guide: huntingGuides
      })
      .from(guideHunterAssociations)
      .innerJoin(
        huntingGuides,
        eq(guideHunterAssociations.guideId, huntingGuides.id)
      )
      .where(eq(guideHunterAssociations.hunterId, hunterId));

      return results.map(result => result.guide);
    }

    async associateHunterToGuide(guideId: number, hunterId: number): Promise<GuideHunterAssociation> {
      // Vérifier d'abord si l'association existe déjà
      const existingAssociation = await db.select()
        .from(guideHunterAssociations)
        .where(
          and(
            eq(guideHunterAssociations.guideId, guideId),
            eq(guideHunterAssociations.hunterId, hunterId)
          )
        );

      if (existingAssociation.length > 0) {
        return existingAssociation[0]; // L'association existe déjà
      }

      // Créer une nouvelle association
      const result = await db.insert(guideHunterAssociations)
        .values({
          guideId,
          hunterId
        })
        .returning();

      return result[0];
    }

    async removeHunterAssociation(guideId: number, hunterId: number): Promise<boolean> {
      const result = await db.delete(guideHunterAssociations)
        .where(
          and(
            eq(guideHunterAssociations.guideId, guideId),
            eq(guideHunterAssociations.hunterId, hunterId)
          )
        )
        .returning();

      return result.length > 0;
    }

    // Vérifie si un utilisateur est super-administrateur
    async isSuperAdmin(userId: number): Promise<boolean> {
      try {
        // Requête SQL unique combinant users.is_super_admin et la table super_admins (1 aller-retour DB au lieu de 2)
        const [row] = await db
          .select({
            isSuperAdmin: users.isSuperAdmin,
            superAdminUserId: superAdmins.userId,
          })
          .from(users)
          .leftJoin(superAdmins, eq(superAdmins.userId, users.id))
          .where(eq(users.id, userId))
          .limit(1);

        if (!row) return false;
        return Boolean(row.isSuperAdmin || row.superAdminUserId);
      } catch (err) {
        console.error('[storage.isSuperAdmin] erreur:', err);
        return false;
      }
    }

    async getSuperAdminUserIds(): Promise<number[]> {
      try {
        const fromTable = await db.select({ userId: superAdmins.userId }).from(superAdmins);
        const fromFlag = await db.select({ id: users.id }).from(users).where(eq(users.isSuperAdmin, true));

        const ids = new Set([
          ...fromTable.map(r => Number(r.userId)),
          ...fromFlag.map(r => Number(r.id))
        ]);

        return Array.from(ids).filter(id => !isNaN(id));
      } catch (error) {
        console.error("Erreur getSuperAdminUserIds:", error);
        return [];
      }
    }

    // Récupère les domaines associés à un utilisateur (IDs uniquement, pour messaging.service)
    async getUserDomains(userId: number): Promise<number[]> {
      try {
        // Si super-admin, accès à TOUS les domaines
        const isSuper = await this.isSuperAdmin(userId);
        if (isSuper) {
          const all = await this.getAllDomains();
          return all.map(d => d.id);
        }

        const domains = await db.select({ domaineId: userDomains.domaineId })
          .from(userDomains)
          .where(and(eq(userDomains.userId, userId), eq(userDomains.active, true)));

        return domains
          .map(d => d.domaineId)
          .filter((id): id is number => id !== null);
      } catch (error) {
        console.error(`Erreur lors de la récupération des IDs de domaines pour l'utilisateur ${userId}:`, error);
        return [];
      }
    }

    // Récupère les objets domaines associés à un utilisateur
    async getUserDomainsByUserId(
      userId: number,
      opts?: { skipSuperAdminCheck?: boolean }
    ): Promise<UserDomain[]> {
      try {
        const isSuper = opts?.skipSuperAdminCheck ? false : await this.isSuperAdmin(userId);
        if (isSuper) {
          const all = await this.getAllDomains();
          return all.map(d => ({
            id: 0, // ID factice pour une affectation virtuelle
            userId,
            domain: d.codeSlug,
            domaineId: d.id,
            active: true,
            role: 'admin',
            createdAt: new Date(),
            zoneGeographique: 'NATIONAL',
            roleMetierId: null
          } as UserDomain));
        }

        return await db.select().from(userDomains).where(eq(userDomains.userId, userId));
      } catch (error) {
        console.error(`Erreur lors de la récupération des domaines pour l'utilisateur ${userId}:`, error);
        return [];
      }
    }

    // Récupère une affectation de domaine par ID
    async getUserDomainById(id: number): Promise<UserDomain | undefined> {
      try {
        const result = await db.select().from(userDomains).where(eq(userDomains.id, id));
        return result[0];
      } catch (error) {
        console.error(`Erreur lors de la récupération de l'affectation domaine ${id}:`, error);
        return undefined;
      }
    }

    // Crée une nouvelle affectation de domaine
    async createUserDomain(data: InsertUserDomain): Promise<UserDomain> {
      try {
        const result = await db.insert(userDomains).values(data).returning();
        if (result[0]?.userId) {
          invalidateUserDomainsCache(Number(result[0].userId));
        }
        return result[0];
      } catch (error) {
        const anyErr = error as any;
        // 23505: unique_violation (Drizzle 0.45+ encapsule PostgresError dans error.cause)
        if (anyErr?.code === '23505' || anyErr?.cause?.code === '23505') {
          try {
            const existing = await db
              .select()
              .from(userDomains)
              .where(and(
                eq(userDomains.userId, (data as any).userId),
                eq(userDomains.domain, (data as any).domain)
              ));
            if (existing?.[0]) return existing[0];
          } catch (e) {
            // Si la lecture échoue, on retombe sur l'erreur originale
          }
        }
        console.error("Erreur lors de la création de l'affectation domaine:", error);
        throw error;
      }
    }

    // Met à jour une affectation de domaine
    async updateUserDomain(id: number, data: Partial<InsertUserDomain>): Promise<UserDomain | undefined> {
      try {
        const result = await db.update(userDomains).set(data).where(eq(userDomains.id, id)).returning();
        if (result[0]?.userId) {
          invalidateUserDomainsCache(Number(result[0].userId));
        }
        return result[0];
      } catch (error) {
        console.error(`Erreur lors de la mise à jour de l'affectation domaine ${id}:`, error);
        throw error;
      }
    }

    // Supprime une affectation de domaine
    async deleteUserDomain(id: number): Promise<boolean> {
      try {
        const result = await db.delete(userDomains).where(eq(userDomains.id, id)).returning();
        if (result[0]?.userId) {
          invalidateUserDomainsCache(Number(result[0].userId));
        }
        return result.length > 0;
      } catch (error) {
        console.error(`Erreur lors de la suppression de l'affectation domaine ${id}:`, error);
        return false;
      }
    }

    // Récupère tous les domaines enregistrés
    async getAllDomains(): Promise<(typeof domaines.$inferSelect)[]> {
      try {
        await db.execute(sql`
          ALTER TABLE domaines
          ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT true,
          ADD COLUMN IF NOT EXISTS allow_self_registration BOOLEAN NOT NULL DEFAULT true,
          ADD COLUMN IF NOT EXISTS allow_password_reset BOOLEAN NOT NULL DEFAULT true
        `).catch(() => {});
        return await db.select().from(domaines).where(eq(domaines.isActive, true));
      } catch (error) {
        console.error("Erreur lors de la récupération de tous les domaines:", error);
        return [];
      }
    }

    // --- Reforestation (CNR) Implementation ---

    async getNurseryTypes(): Promise<ReforestationNurseryType[]> {
      try {
        return await db.select().from(reforestationNurseryTypes).where(eq(reforestationNurseryTypes.isActive, true));
      } catch (error) {
        console.error("Erreur lors de la récupération des types de pépinières:", error);
        return [];
      }
    }

    async addNurseryType(label: string, departement: string): Promise<ReforestationNurseryType> {
      const code = label.toUpperCase().replace(/\s+/g, '_');
      const result = await db.insert(reforestationNurseryTypes).values({
        label,
        code,
        departement,
        isActive: true
      }).returning();
      return result[0];
    }

    async updateNurseryType(id: number, label: string, departement: string): Promise<ReforestationNurseryType | undefined> {
      const result = await db.update(reforestationNurseryTypes)
        .set({ label, departement, updatedAt: new Date() } as any)
        .where(eq(reforestationNurseryTypes.id, id))
        .returning();
      return result[0];
    }

    async deleteNurseryType(id: number): Promise<boolean> {
      const result = await db.update(reforestationNurseryTypes)
        .set({ isActive: false, updatedAt: new Date() } as any)
        .where(eq(reforestationNurseryTypes.id, id))
        .returning();
      return result.length > 0;
    }

    async getPepinieresForMap(): Promise<any[]> {
      try {
        // Cette méthode devrait renvoyer les données consolidées des pépinières
        // Pour l'instant, on se base sur les rapports validés
        const results = await db.select({
          id: reforestationProductionData.id,
          localite: reforestationProductionData.localite,
          nurseryType: reforestationProductionData.nurseryType,
          nbPepinieresPeriode: reforestationProductionData.nbPepinieresPeriode,
          region: reforestationReports.region,
          departement: reforestationReports.departement,
          reportDate: reforestationReports.reportDate
        })
        .from(reforestationProductionData)
        .innerJoin(reforestationReports, eq(reforestationProductionData.reportId, reforestationReports.id))
        .where(and(
          eq(reforestationReports.status, 'valide'),
          sql`${reforestationProductionData.nbPepinieresPeriode} > 0`
        ));

        return results.map(r => ({
          ...r,
          lat: 14.5 + (Math.random() - 0.5) * 2, // Mock coordinates if PostGIS geom not yet used for this
          lon: -14.5 + (Math.random() - 0.5) * 2
        }));
      } catch (error) {
        console.error("Erreur getPepinieresForMap:", error);
        return [];
      }
    }

    async getReforestationZonesForMap(): Promise<any[]> {
      try {
        const results = await db.select({
          id: reforestationFieldData.id,
          localite: reforestationFieldData.localite,
          region: reforestationReports.region,
          departement: reforestationReports.departement,
          pmRegieHa: reforestationFieldData.pmRegieHa,
          pmPriveHa: reforestationFieldData.pmPriveIndivHa,
          reportDate: reforestationReports.reportDate
        })
        .from(reforestationFieldData)
        .innerJoin(reforestationReports, eq(reforestationFieldData.reportId, reforestationReports.id))
        .where(eq(reforestationReports.status, 'valide'));

        return results.map(r => ({
          ...r,
          lat: 14.5 + (Math.random() - 0.5) * 2,
          lon: -14.5 + (Math.random() - 0.5) * 2
        }));
      } catch (error) {
        console.error("Erreur getReforestationZonesForMap:", error);
        return [];
      }
    }

    async getRegionalReforestationStats(region?: string): Promise<any> {
      try {
        const filters = [eq(reforestationReports.status, 'valide')];
        if (region) {
          filters.push(eq(reforestationReports.region, region));
        }

        // 1. Nombre de rapports
        const reportsCountResult = await db.select({ count: count() })
          .from(reforestationReports)
          .where(and(...filters));

        // 2. Total pépinières et gaines (Production)
        const productionStatsResult = await db.select({
          totalPep: sql<number>`sum(${reforestationProductionData.nbPepinieresPeriode})`,
          totalGaines: sql<number>`sum(${reforestationProductionData.gainesEnsemenceesPeriode})`
        })
        .from(reforestationProductionData)
        .innerJoin(reforestationReports, eq(reforestationProductionData.reportId, reforestationReports.id))
        .where(and(...filters));

        // 3. Total plants (Plants Data)
        const plantsStatsResult = await db.select({
          totalPlants: sql<number>`sum(${reforestationPlantsData.regieNbPlants} + ${reforestationPlantsData.priveIndivNbPlants} + ${reforestationPlantsData.villagCommNbPlants} + ${reforestationPlantsData.scolaireNbPlants})`
        })
        .from(reforestationPlantsData)
        .innerJoin(reforestationReports, eq(reforestationPlantsData.reportId, reforestationReports.id))
        .where(and(...filters));

        // 4. Total reboisement terrain (Field Data)
        const fieldStatsResult = await db.select({
          totalHa: sql<number>`sum(${reforestationFieldData.pmRegieHa} + ${reforestationFieldData.pmPriveIndivHa} + ${reforestationFieldData.pmVillagCommHa} + ${reforestationFieldData.pmScolaireHa})`,
          totalPlantsField: sql<number>`sum(${reforestationFieldData.pmRegiePlants} + ${reforestationFieldData.pmPriveIndivPlants} + ${reforestationFieldData.pmVillagCommPlants} + ${reforestationFieldData.pmScolairePlants})`
        })
        .from(reforestationFieldData)
        .innerJoin(reforestationReports, eq(reforestationFieldData.reportId, reforestationReports.id))
        .where(and(...filters));

        return {
          reportCount: Number(reportsCountResult[0]?.count || 0),
          nurseryCount: Number(productionStatsResult[0]?.totalPep || 0),
          gainesCount: Number(productionStatsResult[0]?.totalGaines || 0),
          totalPlants: Number(plantsStatsResult[0]?.totalPlants || 0),
          totalHa: Number(fieldStatsResult[0]?.totalHa || 0),
          totalPlantsField: Number(fieldStatsResult[0]?.totalPlantsField || 0)
        };
      } catch (error) {
        console.error("Erreur getRegionalReforestationStats:", error);
        return { reportCount: 0, nurseryCount: 0, totalPlants: 0, totalHa: 0 };
      }
    }

    async getMySectorAgentsByDomain(region: string, domain: string): Promise<User[]> {
      try {
        const results = await db.select({
          user: users
        })
        .from(users)
        .innerJoin(userDomains, eq(users.id, userDomains.userId))
        .where(and(
          eq(users.region, region),
          eq(userDomains.domain, domain),
          eq(userDomains.active, true)
        ));

        return results.map(r => r.user);
      } catch (error) {
        console.error("Erreur getMySectorAgentsByDomain:", error);
        return [];
      }
    }

    async getReforestationActivities(region?: string): Promise<any[]> {
      try {
        const filters = [eq(reforestationReports.status, 'valide')];
        if (region) {
          filters.push(eq(reforestationReports.region, region));
        }

        const results = await db.select()
          .from(reforestationReports)
          .where(and(...filters))
          .orderBy(desc(reforestationReports.createdAt))
          .limit(10);

        return results;
      } catch (error) {
        console.error("Erreur getReforestationActivities:", error);
        return [];
      }
    }

    async checkReforestationReportExists(userId: number, period: string): Promise<boolean> {
      try {
        const results = await db.select({ id: reforestationReports.id })
          .from(reforestationReports)
          .where(and(
            eq(reforestationReports.createdBy, userId),
            eq(reforestationReports.period, period)
          ))
          .limit(1);
        return results.length > 0;
      } catch (error) {
        console.error("Erreur checkReforestationReportExists:", error);
        return false;
      }
    }

    async createReforestationReport(
      report: InsertReforestationReport,
      production: InsertReforestationProductionData[],
      plants: InsertReforestationPlantsData[],
      species: InsertReforestationSpeciesData[],
      field: InsertReforestationFieldData[]
    ): Promise<ReforestationReport> {
      try {
        return await db.transaction(async (tx) => {
          // 1. Créer le rapport principal
          const [newReport] = await tx.insert(reforestationReports).values(report).returning();
          const reportId = newReport.id;

          // 2. Insérer les données de production
          if (production.length > 0) {
            await tx.insert(reforestationProductionData).values(
              production.map(p => ({ ...p, reportId }))
            );
          }

          // 3. Insérer les données de plants
          if (plants.length > 0) {
            await tx.insert(reforestationPlantsData).values(
              plants.map(p => ({ ...p, reportId }))
            );
          }

          // 4. Insérer les données d'espèces
          if (species.length > 0) {
            await tx.insert(reforestationSpeciesData).values(
              species.map(s => ({ ...s, reportId }))
            );
          }

          // 5. Insérer les données de terrain
          if (field.length > 0) {
            await tx.insert(reforestationFieldData).values(
              field.map(f => ({ ...f, reportId }))
            );
          }

          return newReport;
        });
      } catch (error) {
        console.error("Erreur createReforestationReport:", error);
        throw error;
      }
    }

    async getReforestationReports(filters: any): Promise<ReforestationReport[]> {
      try {
        const conditions = [];
        if (filters.region) conditions.push(eq(reforestationReports.region, filters.region));
        if (filters.departement) conditions.push(eq(reforestationReports.departement, filters.departement));
        if (filters.status) conditions.push(eq(reforestationReports.status, filters.status));
        if (filters.period) conditions.push(eq(reforestationReports.period, filters.period));
        if (filters.createdBy) conditions.push(eq(reforestationReports.createdBy, filters.createdBy));

        const reportCols = getTableColumns(reforestationReports);

        return await db.select({
          ...reportCols,
          creatorGrade: agents.grade,
          creatorFirstName: sql`COALESCE(${agents.prenom}, ${users.firstName})`,
          creatorLastName: sql`COALESCE(${agents.nom}, ${users.lastName})`,
          creatorMatricule: sql`COALESCE(${users.matricule}, ${agents.matriculeSol})`,
          creatorGenre: agents.genre,
        })
          .from(reforestationReports)
          .leftJoin(users, eq(users.id, reforestationReports.createdBy))
          .leftJoin(agents, eq(agents.userId, users.id))
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(desc(reforestationReports.createdAt));
      } catch (error) {
        console.error("Erreur getReforestationReports:", error);
        return [];
      }
    }

    async getReforestationReportById(id: number): Promise<any> {
      try {
        const [report] = await db.select().from(reforestationReports).where(eq(reforestationReports.id, id)).limit(1);
        if (!report) return undefined;

        const production = await db.select().from(reforestationProductionData).where(eq(reforestationProductionData.reportId, id));
        const plants = await db.select().from(reforestationPlantsData).where(eq(reforestationPlantsData.reportId, id));
        const species = await db.select().from(reforestationSpeciesData).where(eq(reforestationSpeciesData.reportId, id));
        const field = await db.select().from(reforestationFieldData).where(eq(reforestationFieldData.reportId, id));

        return {
          ...report,
          production,
          plants,
          species,
          field
        };
      } catch (error) {
        console.error("Erreur getReforestationReportById:", error);
        return undefined;
      }
    }

    async getConsolidatedNationalReforestationData(period: string): Promise<any> {
      try {
        // Au niveau national, on consolide les rapports de niveau 'region' validés
        const reports = await db.select({ id: reforestationReports.id })
          .from(reforestationReports)
          .where(and(
            eq(reforestationReports.period, period),
            eq(reforestationReports.status, 'valide'),
            eq(reforestationReports.level, 'region')
          ));

        const reportIds = reports.map(r => r.id);
        if (reportIds.length === 0) return { production: [], plants: [], species: [], field: [] };

        const production = await db.select().from(reforestationProductionData).where(inArray(reforestationProductionData.reportId, reportIds));
        const plants = await db.select().from(reforestationPlantsData).where(inArray(reforestationPlantsData.reportId, reportIds));
        const species = await db.select().from(reforestationSpeciesData).where(inArray(reforestationSpeciesData.reportId, reportIds));
        const field = await db.select().from(reforestationFieldData).where(inArray(reforestationFieldData.reportId, reportIds));

        return { production, plants, species, field };
      } catch (error) {
        console.error("Erreur getConsolidatedNationalReforestationData:", error);
        return { production: [], plants: [], species: [], field: [] };
      }
    }

    async getConsolidatedReforestationData(region: string, period: string): Promise<any> {
      try {
        // Au niveau régional, on consolide les rapports de niveau 'departement' de cette région validés
        const reports = await db.select({ id: reforestationReports.id })
          .from(reforestationReports)
          .where(and(
            eq(reforestationReports.region, region),
            eq(reforestationReports.period, period),
            inArray(reforestationReports.status, ['soumis', 'valide']),
            inArray(reforestationReports.level, ['commune', 'arrondissement', 'departement'])
          ));

        const reportIds = reports.map(r => r.id);
        if (reportIds.length === 0) return { production: [], plants: [], species: [], field: [] };

        const production = await db.select().from(reforestationProductionData).where(inArray(reforestationProductionData.reportId, reportIds));
        const plants = await db.select().from(reforestationPlantsData).where(inArray(reforestationPlantsData.reportId, reportIds));
        const species = await db.select().from(reforestationSpeciesData).where(inArray(reforestationSpeciesData.reportId, reportIds));
        const field = await db.select().from(reforestationFieldData).where(inArray(reforestationFieldData.reportId, reportIds));

        return { production, plants, species, field };
      } catch (error) {
        console.error("Erreur getConsolidatedReforestationData:", error);
        return { production: [], plants: [], species: [], field: [] };
      }
    }

    async updateReforestationReportStatus(id: number, status: string): Promise<ReforestationReport | undefined> {
      try {
        const result = await db.update(reforestationReports)
          .set({ status, updatedAt: new Date(), version: sql`${reforestationReports.version} + 1` } as any)
          .where(eq(reforestationReports.id, id))
          .returning();
        return result[0];
      } catch (error) {
        console.error("Erreur updateReforestationReportStatus:", error);
        return undefined;
      }
    }

    async updateReforestationReportStatusWithVersion(
      id: number,
      status: string,
      expectedVersion: number | null
    ): Promise<
      | { status: 'updated'; report: ReforestationReport }
      | { status: 'not_found' }
      | { status: 'conflict'; currentReport: ReforestationReport }
    > {
      const whereClause =
        expectedVersion !== null
          ? and(eq(reforestationReports.id, id), eq(reforestationReports.version, expectedVersion))
          : eq(reforestationReports.id, id);

      const result = await db
        .update(reforestationReports)
        .set({ status, updatedAt: new Date(), version: sql`${reforestationReports.version} + 1` } as any)
        .where(whereClause)
        .returning();

      if (result[0]) {
        return { status: 'updated', report: result[0] };
      }

      const current = await this.getReforestationReportById(id);
      if (!current) {
        return { status: 'not_found' };
      }
      return { status: 'conflict', currentReport: current };
    }

    async deleteReforestationReport(id: number): Promise<boolean> {
      try {
        await db.transaction(async (tx) => {
          await tx.delete(reforestationProductionData).where(eq(reforestationProductionData.reportId, id));
          await tx.delete(reforestationPlantsData).where(eq(reforestationPlantsData.reportId, id));
          await tx.delete(reforestationSpeciesData).where(eq(reforestationSpeciesData.reportId, id));
          await tx.delete(reforestationFieldData).where(eq(reforestationFieldData.reportId, id));
          await tx.delete(reforestationReports).where(eq(reforestationReports.id, id));
        });
        return true;
      } catch (error) {
        console.error("Erreur deleteReforestationReport:", error);
        return false;
      }
    }

    async getLastReforestationReport(location: { region: string; departement?: string; arrondissement?: string; commune?: string }): Promise<ReforestationReport | undefined> {
      try {
        const conditions = [eq(reforestationReports.region, location.region)];
        if (location.departement) conditions.push(eq(reforestationReports.departement, location.departement));
        if (location.arrondissement) conditions.push(eq(reforestationReports.arrondissement, location.arrondissement));
        if (location.commune) conditions.push(eq(reforestationReports.commune, location.commune));

        const results = await db.select()
          .from(reforestationReports)
          .where(and(...conditions))
          .orderBy(desc(reforestationReports.reportDate))
          .limit(1);

        return results[0];
      } catch (error) {
        console.error("Erreur getLastReforestationReport:", error);
        return undefined;
      }
    }

    async getReforestationLocalites(departement: string): Promise<ReforestationLocalite[]> {
      try {
        return await db.select()
          .from(reforestationLocalites)
          .where(and(
            eq(reforestationLocalites.departement, departement),
            sql`${reforestationLocalites.deletedAt} IS NULL`
          ));
      } catch (error) {
        console.error("Erreur getReforestationLocalites:", error);
        return [];
      }
    }

    async addReforestationLocalite(data: InsertReforestationLocalite): Promise<ReforestationLocalite> {
      try {
        const result = await db.insert(reforestationLocalites).values(data).returning();
        return result[0];
      } catch (error) {
        console.error("Erreur addReforestationLocalite:", error);
        throw error;
      }
    }

    async softDeleteReforestationLocalite(id: number, userId: number): Promise<boolean> {
      try {
        const result = await db.update(reforestationLocalites)
          .set({ deletedAt: new Date(), deletedBy: userId } as any)
          .where(eq(reforestationLocalites.id, id))
          .returning();
        return result.length > 0;
      } catch (error) {
        console.error("Erreur softDeleteReforestationLocalite:", error);
        return false;
      }
    }

    async getCatalogSpecies(): Promise<any[]> {
      try {
        return await db.select().from(reforestationSpeciesCatalog).orderBy(reforestationSpeciesCatalog.name);
      } catch (error) {
        console.error("Erreur getCatalogSpecies:", error);
        return [];
      }
    }

    async addCatalogSpecies(name: string, category: string): Promise<any> {
      try {
        const result = await db.insert(reforestationSpeciesCatalog).values({ name, category }).returning();
        return result[0];
      } catch (error) {
        console.error("Erreur addCatalogSpecies:", error);
        throw error;
      }
    }

    async bulkAddCatalogSpecies(items: any[]): Promise<number> {
      try {
        const result = await db.insert(reforestationSpeciesCatalog).values(items).returning();
        return result.length;
      } catch (error) {
        console.error("Erreur bulkAddCatalogSpecies:", error);
        return 0;
      }
    }

    async deleteCatalogSpecies(id: number): Promise<boolean> {
      try {
        const result = await db.delete(reforestationSpeciesCatalog).where(eq(reforestationSpeciesCatalog.id, id)).returning();
        return result.length > 0;
      } catch (error) {
        console.error("Erreur deleteCatalogSpecies:", error);
        return false;
      }
    }

    async getCatalogCategories(): Promise<any[]> {
      try {
        return await db.select().from(reforestationSpeciesCategories).orderBy(reforestationSpeciesCategories.name);
      } catch (error) {
        console.error("Erreur getCatalogCategories:", error);
        return [];
      }
    }

    async addCatalogCategory(name: string): Promise<any> {
      try {
        const result = await db.insert(reforestationSpeciesCategories).values({ name }).returning();
        return result[0];
      } catch (error) {
        console.error("Erreur addCatalogCategory:", error);
        throw error;
      }
    }

    async updateCatalogCategory(id: number, name: string): Promise<any> {
      try {
        const result = await db.update(reforestationSpeciesCategories)
          .set({ name })
          .where(eq(reforestationSpeciesCategories.id, id))
          .returning();
        return result[0];
      } catch (error) {
        console.error("Erreur updateCatalogCategory:", error);
        return undefined;
      }
    }

    async deleteCatalogCategory(id: number): Promise<boolean> {
      try {
        const result = await db.delete(reforestationSpeciesCategories).where(eq(reforestationSpeciesCategories.id, id)).returning();
        return result.length > 0;
      } catch (error) {
        console.error("Erreur deleteCatalogCategory:", error);
        return false;
      }
    }

    // Push Notification operations
    async getPushSubscriptionsByUserId(userId: number): Promise<PushSubscription[]> {
      return await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    }

    async getPushSubscriptionByEndpoint(endpoint: string): Promise<PushSubscription | undefined> {
      const result = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
      return result[0];
    }

    async createPushSubscription(data: InsertPushSubscription): Promise<PushSubscription> {
      const result = await db.insert(pushSubscriptions).values(data).returning();
      return result[0];
    }

    async deletePushSubscription(endpoint: string): Promise<boolean> {
      const result = await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).returning();
      return result.length > 0;
    
    }
  }

  // Use the database storage implementation
  export const storage = new DatabaseStorage();



