import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { comparePassword, hashPassword } from '../lib/passwordHash.js';
import { eq, sql } from 'drizzle-orm';
import { Request, Response } from 'express';
import { z } from 'zod';
import { agents, rolesMetier, users } from '../../shared/schema.js';
import { db, pg } from '../db.js';
import { storage } from '../storage.js';
import { ensureRolesMetierPilotageColumns } from './rolesMetier.controller.js';
import { countVisibleActiveDomaines, isDomainChannelAllowed, isDomainPasswordResetAllowed, isDomainSelfRegistrationAllowed } from './domaines.controller.js';
import { detectClientChannel, getChannelBlockedMessage } from '../lib/clientChannel.js';
import { getSessionInactivityLockMs, getSessionMaxAgeMs } from '../sessionConfig.js';
import { loadPersistedSessionPolicy } from '../lib/sessionHealth.js';
import { getJwtSecret } from '../lib/securitySecrets.js';
import { extractClientIp } from '../lib/clientIp.js';
import { recordAuthFailure } from '../lib/securityMonitor.js';
import { disconnectReplacedUserSockets, disconnectSessionSockets } from '../lib/socketAuth.js';
import { checkDistributedRateLimit } from '../lib/redisClient.js';
import {
    issuePasswordResetOtp,
    normalizeResetEmail,
    verifyAndConsumePasswordResetOtp,
} from '../lib/passwordReset.js';
import {
    issueEmailChangeOtp,
    maskEmailForAlert,
    verifyAndConsumeEmailChangeOtp,
} from '../lib/emailChange.js';
import {
    beginSuperAdminTwoFactorSetup,
    confirmEnableSuperAdminTwoFactor,
    createLoginTwoFactorChallenge,
    disableSuperAdminTwoFactor,
    getSuperAdminTwoFactorRecord,
    getSuperAdminTwoFactorStatus,
    regenerateSuperAdminBackupCodes,
    resendLoginTwoFactorEmailOtp,
    verifyAndConsumeLoginTwoFactorChallenge,
    verifySuperAdminSensitiveActionCode,
} from '../lib/superAdminTwoFactor.js';
import {
    ensureNavMenuAndPasswordAuditSchema,
    resolveDisabledNavKeysForUser,
} from './navMenuRules.controller.js';
import {
    ensureAccountDeletionSchema,
    requestAccountDeletion,
    submitAccountReactivationRequest,
    verifyUserPlainPassword,
} from '../lib/accountDeletion.js';
import { validateEmailDomainDeliverable } from '../lib/emailDomainValidation.js';
import {
    isPasswordResetSmtpConfigured,
    sendEmailChangeConfirmedEmail,
    sendEmailChangedAlertEmail,
    sendEmailChangeOtpEmail,
    sendPasswordChangedConfirmEmail,
    sendPasswordResetOtpEmail,
    sendTwoFactorOtpEmail,
    sendTwoFactorSecurityAlertEmail,
} from '../utils/mailer.js';
import {
    activateSingleUserSession,
    backfillSessionRouteMap,
    deleteCachedSessionRouteMap,
    generateSessionRouteMap,
    getSessionRouteMap,
    revokeUserActiveSession,
    setCachedSessionRouteMap,
} from '../lib/singleSession.js';
import { evaluateLoginDeviceSecurity } from '../lib/deviceSecurity.js';

// Schéma de validation pour l'inscription
const registerSchema = z.object({
    username: z.string().min(3, "Le nom d'utilisateur doit contenir au moins 3 caractères"),
    email: z.string().email("Email invalide"),
    password: z.string().min(6, "Le mot de passe doit contenir au moins 6 caractères"),
    firstName: z.string().min(2, "Le prénom doit contenir au moins 2 caractères").optional(),
    lastName: z.string().min(2, "Le nom de famille doit contenir au moins 2 caractères").optional(),
});

export const login = async (req: Request, res: Response) => {
    try {
        const { identifier, password: rawPassword } = req.body || {};
        if (typeof identifier !== 'string' || (rawPassword !== undefined && rawPassword !== null && typeof rawPassword !== 'string')) {
            return res.status(400).json({ message: "Format d'identifiants invalide" });
        }
        // Nettoyer le mot de passe : supprimer les espaces et les guillemets entourants
        const password = typeof rawPassword === 'string'
            ? rawPassword.trim().replace(/^["']+|["']+$/g, '')
            : rawPassword;
        console.log('[LOGIN] Tentative de connexion pour:', identifier);

        const idValue = identifier.trim();
        if (!idValue) {
            return res.status(400).json({ message: "Identifiant requis" });
        }
        if (idValue.length > 254 || (typeof password === 'string' && password.length > 256)) {
            return res.status(400).json({ message: "Identifiant ou mot de passe trop long" });
        }

        let currentDomain = '';
        const domainHeaderRaw = (req.headers as any)['x-domain'];
        if (Array.isArray(domainHeaderRaw)) currentDomain = String(domainHeaderRaw[0] || '');
        else if (typeof domainHeaderRaw === 'string') currentDomain = domainHeaderRaw;
        if (!currentDomain && (req.body as any)?.domain) {
            currentDomain = String((req.body as any).domain || '');
        }
        
        const normalizedLoginDomain = currentDomain.toUpperCase().trim();
        const isAlerteLogin = normalizedLoginDomain === 'ALERTE';
        const isSystemLogin = normalizedLoginDomain === 'SYSTEM';
        const clientChannelInfo = detectClientChannel(req);
        if (clientChannelInfo.suspiciousSpoof) {
            recordAuthFailure(
                req,
                idValue,
                `usurpation canal client détectée (${clientChannelInfo.spoofReason || 'unknown'})`
            );
        }

        console.log(`[LOGIN] Recherche par identifiant: ${idValue}, Domaine: ${currentDomain}`);
        const isBcryptHash = (value: string | null | undefined): boolean => {
            if (!value) return false;
            return (/^\$2[aby]\$/.test(value) && value.length >= 59 && value.length <= 64);
        };

        let user;
        if (isAlerteLogin) {
            // Pour ALERTE, chercher par username puis par matricule (users.matricule / agents.matricule_sol, avec ou sans espaces)
            user = await storage.getUserByUsername(idValue);
            if (!user) {
                user = await storage.getUserByMatricule(idValue);
            }
        } else {
            const candidates = await storage.findUserCandidatesByIdentifier(idValue);
            if (candidates.length <= 1 || !password || String(password).trim() === '') {
                user = candidates[0];
            } else {
                // Si plusieurs comptes partagent le même numéro de téléphone, sélectionner celui dont le mot de passe correspond
                for (const candidate of candidates) {
                    const pwd = candidate.password;
                    if (!pwd) continue;
                    const matchesPwd = isBcryptHash(pwd)
                        ? await comparePassword(password, pwd)
                        : password === pwd;
                    if (matchesPwd) {
                        user = candidate;
                        break;
                    }
                }
                if (!user) {
                    user = candidates[0];
                }
            }
        }

        if (!user) {
            console.log('[LOGIN] Utilisateur non trouvé:', idValue);
            recordAuthFailure(req, idValue, 'identifiant inexistant');
            // Historique : tentative de connexion avec identifiant inconnu
            try {
                await storage.createHistory({
                    userId: null,
                    operation: 'login_failed',
                    entityType: 'auth',
                    entityId: 0,
                    details: `Tentative de connexion échouée : identifiant "${idValue}" non trouvé - IP: ${extractClientIp(req)}`,
                });
            } catch { }
            return res.status(401).json({ message: "Connexion impossible" });
        } else {
            console.log('[LOGIN] Utilisateur trouvé:', user.username);
         // Vérifier si l'utilisateur a un rôle métier par défaut ou superviseur (inutile pour un compte chasseur pur)
        let skipPassword = false;
        let userRoleMetierCode: string | null = null;
        let userRoleMetierLabel: string | null = null;
        let isSupervisorRole = false;
        let isDefaultRole = false;
        let territorialScope: string | null = null;
        let pilotageDomains: string[] = [];
        let agentGrade: any = null;
        let agentGenre: any = null;

        const baseRoleLower = String((user as any).role || '').toLowerCase();
        if (baseRoleLower !== 'hunter') {
            try {
                await ensureRolesMetierPilotageColumns();
                const agentRows = await db
                    .select({
                        roleMetierId: agents.roleMetierId,
                        grade: agents.grade,
                        genre: agents.genre,
                        roleMetierCode: rolesMetier.code,
                        roleMetierLabel: rolesMetier.labelFr,
                        roleMetierIsDefault: rolesMetier.isDefault,
                        roleMetierIsSupervisor: rolesMetier.isSupervisor,
                        territorialScope: rolesMetier.territorialScope,
                        pilotageDomains: rolesMetier.pilotageDomains,
                    })
                    .from(agents)
                    .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
                    .where(eq(agents.userId as any, (user as any).id as any))
                    .limit(1);

                if (agentRows.length > 0) {
                    agentGrade = agentRows[0].grade ?? null;
                    agentGenre = agentRows[0].genre ?? null;
                    userRoleMetierCode = agentRows[0].roleMetierCode ?? null;
                    userRoleMetierLabel = agentRows[0].roleMetierLabel ?? null;
                    isDefaultRole = false;
                    isSupervisorRole = agentRows[0].roleMetierIsSupervisor ?? false;
                    territorialScope = (agentRows[0] as any).territorialScope ?? null;
                    pilotageDomains = Array.isArray((agentRows[0] as any).pilotageDomains)
                        ? (agentRows[0] as any).pilotageDomains
                        : [];

                    // Un mot de passe / code secret est toujours requis (plus de connexion sans mot de passe).
                }
            } catch (err) {
                console.warn('[LOGIN] Erreur vérification rôle métier:', err);
            }
        }

        // --- Diagnostic détaillé pour le mot de passe ---
        const storedPwd = user.password;
        const storedPwdType = !storedPwd ? 'NULL/EMPTY' : isBcryptHash(storedPwd) ? 'BCRYPT' : 'PLAIN';
        console.log(`[LOGIN] Diagnostic mdp pour ${user.username}: type_stocké=${storedPwdType}, longueur_stockée=${storedPwd?.length ?? 0}, mdp_fourni=${password ? 'OUI (' + password.length + ' chars)' : 'NON'}, skipPassword=${skipPassword}, isAlerteLogin=${isAlerteLogin}`);

        if (!skipPassword) {
            // --- ALERTE : initialisation du mot de passe si jamais défini ---
            // Les utilisateurs ALERTE n'avaient pas de mot de passe avant.
            // Si le mot de passe stocké est null, vide, ou n'est pas un hash bcrypt valide,
            // on traite la première connexion comme une initialisation du mot de passe.
            if (isAlerteLogin && (!storedPwd || storedPwd.trim() === '' || storedPwd === 'null' || !isBcryptHash(storedPwd))) {
                if (password !== "0000") {
                    console.log(`[LOGIN] Tentative d'initialisation de mot de passe ALERTE avec un mot de passe incorrect: ${password}`);
                    return res.status(401).json({ message: "Connexion impossible" });
                }
                console.log(`[LOGIN] ALERTE première connexion: initialisation du mot de passe pour ${user.username}`);
                try {
                    const newHash = await hashPassword(password, 10);
                    await storage.updateUser(user.id, { password: newHash } as any);
                    console.log(`[LOGIN] Mot de passe ALERTE initialisé avec '0000' avec succès pour ${user.username}`);
                    // Le mot de passe vient d'être défini, on continue la connexion
                } catch (initErr) {
                    console.error('[LOGIN] Erreur initialisation mot de passe ALERTE:', initErr);
                    return res.status(500).json({ message: "Erreur lors de l'initialisation du mot de passe" });
                }
            } else {
                // --- Vérification normale du mot de passe ---
                let passwordOk = false;
                if (isBcryptHash(storedPwd)) {
                    // Comparaison sécurisée via bcrypt (threadpool libuv non bloquant)
                    passwordOk = await comparePassword(password, storedPwd as string);
                    console.log(`[LOGIN] Comparaison bcrypt pour ${user.username}: résultat=${passwordOk}`);
                    if (!passwordOk) {
                        console.log('[LOGIN] Mot de passe (bcrypt) incorrect pour:', user.username);
                        recordAuthFailure(req, user.username || idValue, 'mot de passe incorrect');
                        try {
                            await storage.createHistory({ userId: user.id, operation: 'login_failed', entityType: 'auth', entityId: user.id, details: `Mot de passe incorrect pour ${user.username} - IP: ${extractClientIp(req)}` });
                        } catch { }
                        return res.status(401).json({ message: "Connexion impossible" });
                    }
                } else {
                    // Ancien mot de passe en clair: comparer en clair puis migrer vers hash si OK
                    console.log(`[LOGIN] Comparaison plain text pour ${user.username}`);
                    if (password !== storedPwd) {
                        console.log(`[LOGIN] Mot de passe (plain) incorrect pour: ${user.username}`);
                        recordAuthFailure(req, user.username || idValue, 'mot de passe incorrect');
                        try {
                            await storage.createHistory({ userId: user.id, operation: 'login_failed', entityType: 'auth', entityId: user.id, details: `Mot de passe incorrect pour ${user.username} - IP: ${extractClientIp(req)}` });
                        } catch { }
                        return res.status(401).json({ message: "Connexion impossible" });
                    }
                    // Migration vers bcrypt
                    try {
                        const newHash = await hashPassword(password, 10);
                        await storage.updateUser(user.id, { password: newHash } as any);
                        console.log('[LOGIN] Mot de passe migré vers bcrypt pour:', user.username);
                    } catch (mErr) {
                        console.error('[LOGIN] Erreur de migration du mot de passe pour', user.username, mErr);
                    }
            }
        }
    }

        if ((user as any).active === false || (user as any).isActive === false) {
            console.warn(`[LOGIN] Compte inactif pour ${user.username} (role=${user.role})`);
            try {
                await ensureAccountDeletionSchema();
                const delRes = await pg.query(
                    `SELECT deletion_requested_at, reactivation_requested_at, anonymized_at, is_suspended
                     FROM users WHERE id = $1 LIMIT 1`,
                    [user.id]
                );
                const delRow = delRes.rows?.[0];
                if (delRow?.anonymized_at) {
                    return res.status(401).json({
                        message: "Ce compte a été définitivement supprimé.",
                        code: "ACCOUNT_ANONYMIZED",
                    });
                }
                if (delRow?.deletion_requested_at && !delRow?.is_suspended) {
                    return res.status(403).json({
                        message: delRow.reactivation_requested_at
                            ? "Votre compte est désactivé suite à votre demande de suppression. Votre demande de réactivation est déjà en cours d'examen par le support technique."
                            : "Votre compte est désactivé suite à votre demande de suppression, en attente de clôture en fin de campagne.",
                        code: "ACCOUNT_DELETION_PENDING",
                        deletionRequestedAt: delRow.deletion_requested_at,
                        reactivationRequestedAt: delRow.reactivation_requested_at || null,
                    });
                }
            } catch {
                // fallback message classique
            }
            return res.status(401).json({ message: "Ce compte est actuellement désactivé. Veuillez contacter un administrateur pour le réactiver." });
        }

        // Paralléliser les vérifications indépendantes (super-admin, domaines actifs visibles en cache, domaines utilisateur).
        // Règle absolue : l'accès au domaine/APK ALERTE exige TOUJOURS une habilitation explicite dans
        // Affectations (user_domains), y compris pour les cadres disposant d'une Portée KPI.
        // Cocher ALERTE dans la Portée KPI donne uniquement la consultation Web (/pilotage), jamais l'APK Alerte.
        const needDomainLookup = Boolean(
            currentDomain && !skipPassword && (isAlerteLogin || !territorialScope)
        );
        let domainsLookupError: any = null;
        const [isSuperAdmin, visibleActiveCount, userDomainsList, channelPolicy] = await Promise.all([
            storage.isSuperAdmin(user.id),
            isSystemLogin ? Promise.resolve(-1) : countVisibleActiveDomaines().catch(() => -1),
            needDomainLookup
                ? storage.getUserDomainsByUserId(user.id, { skipSuperAdminCheck: true }).catch((e) => {
                      domainsLookupError = e;
                      return null;
                  })
                : Promise.resolve(null),
            isSystemLogin
                ? Promise.resolve<{ allowed: boolean; domaineName?: string }>({ allowed: true })
                : isDomainChannelAllowed(normalizedLoginDomain, clientChannelInfo.channel).catch(
                      (): { allowed: boolean; domaineName?: string } => ({ allowed: true })
                  ),
        ]);

        // Mesure de sécurité :
        // 1) L'accès neutre SYSTEM (/connexion ou Ctrl+Shift+G) est réservé exclusivement au Super-Administrateur.
        // 2) Lorsque 0 domaine actif n'est marqué visible, seul le Super-Administrateur peut se connecter.
        // 3) Contrôle des canaux (Web / Desktop / APK) par domaine — règle absolue : le Super-Administrateur
        //    conserve TOUJOURS l'accès Web (bypass inconditionnel).
        if (!isSuperAdmin) {
            if (isSystemLogin) {
                recordAuthFailure(req, user.username || idValue, 'accès SYSTEM refusé (non Super-Admin)');
                void storage.createHistory({
                    userId: user.id,
                    operation: 'login_failed',
                    entityType: 'auth',
                    entityId: user.id,
                    details: `Tentative d'accès SYSTEM refusée pour ${user.username} (non Super-Admin) - IP: ${extractClientIp(req)}`,
                }).catch(() => {});
                return res.status(401).json({
                    message: "Connexion impossible",
                });
            }

            if (visibleActiveCount === 0) {
                void storage.createHistory({
                    userId: user.id,
                    operation: 'login_failed',
                    entityType: 'auth',
                    entityId: user.id,
                    details: `Connexion refusée pour ${user.username} : aucun domaine actif et visible`,
                }).catch(() => {});
                return res.status(401).json({
                    message: "Connexion impossible",
                });
            }

            if (channelPolicy && !channelPolicy.allowed) {
                const clientIp = extractClientIp(req);
                recordAuthFailure(
                    req,
                    user.username || idValue,
                    `canal ${clientChannelInfo.channel} désactivé (${channelPolicy.domaineName || normalizedLoginDomain || 'global'})`
                );
                void storage.createHistory({
                    userId: user.id,
                    operation: 'login_failed',
                    entityType: 'auth',
                    entityId: user.id,
                    details: `Connexion refusée sur canal ${clientChannelInfo.channel} pour ${user.username} (domaine: ${channelPolicy.domaineName || normalizedLoginDomain || 'défaut'}) - IP: ${clientIp}`,
                }).catch(() => {});

                if (clientChannelInfo.channel === 'web') {
                    const rl = await checkDistributedRateLimit(`web_blocked_login:${clientIp}`, 5, 15 * 60);
                    if (!rl.allowed) {
                        return res.status(429).json({
                            message: 'Trop de tentatives échouées. Veuillez réessayer dans 15 minutes.',
                        });
                    }
                }

                return res.status(403).json({
                    message: getChannelBlockedMessage(clientChannelInfo.channel),
                    code: 'CHANNEL_ACCESS_DISABLED',
                    channel: clientChannelInfo.channel,
                });
            }
        }

        if (needDomainLookup && !isSuperAdmin) {
            if (domainsLookupError) {
                return res.status(500).json({ message: "Erreur serveur lors de la vérification du domaine" });
            }
            const normalized = currentDomain.toUpperCase().trim();
            const match = Array.isArray(userDomainsList)
                ? userDomainsList.find((d: any) => String(d?.domain || '').toUpperCase() === normalized)
                : undefined;
            if (!match) {
                console.warn(`[LOGIN] Domaine non autorisé (${normalized}) pour ${user.username}`);
                return res.status(401).json({ message: "Connexion impossible" });
            }
            if ((match as any).active === false) {
                console.warn(`[LOGIN] Domaine inactif (${normalized}) pour ${user.username}`);
                return res.status(401).json({ message: "Connexion impossible" });
            }

            // Si un rôle spécifique est défini pour ce domaine, on l'utilise,
            // SAUF si un user_domains.role périmé contredit le rang hiérarchique canonique
            // agent (Régional) <-> sub-agent (Secteur) enregistré dans users.role.
            const baseRoleNorm = String((user as any).role || '').trim().toLowerCase().replace(/_/g, '-');
            const domainRoleNorm = String((match as any).role || '').trim().toLowerCase().replace(/_/g, '-');
            const isAgentRankConflict =
                (baseRoleNorm === 'agent' && domainRoleNorm === 'sub-agent') ||
                (baseRoleNorm === 'sub-agent' && domainRoleNorm === 'agent');
            if (domainRoleNorm && !isAgentRankConflict) {
                (user as any).role = domainRoleNorm;
            }
        }

        const loginTime = new Date();
        (user as any).lastLogin = loginTime;

        // Normaliser le rôle (ex: "sub_agent" -> "sub-agent") pour un comportement cohérent
        const normalizedRole = String((user as any).role || '')
            .toLowerCase()
            .replace(/_/g, '-');

        // Résoudre guideId depuis hunting_guides pour les comptes guides
        let resolvedGuideId: number | null = (user as any).guideId ? Number((user as any).guideId) : null;
        if (normalizedRole === 'hunting-guide' && !resolvedGuideId) {
            try {
                const gRows: any[] = await db.execute(
                    sql`SELECT id FROM hunting_guides WHERE user_id = ${user.id} LIMIT 1` as any
                ) as any[];
                if (gRows?.[0]?.id) {
                    resolvedGuideId = Number(gRows[0].id);
                }
            } catch {}
        }

        // Contrôle unifié de sécurité du terminal (APK / Desktop / Web), empreinte, builds et anti-capture
        let deviceEval: Awaited<ReturnType<typeof evaluateLoginDeviceSecurity>> | null = null;
        try {
            deviceEval = await evaluateLoginDeviceSecurity({
                userId: user.id,
                username: user.username,
                role: normalizedRole,
                isSuperAdmin,
                req,
            });
        } catch (devSecErr) {
            if (process.env.NODE_ENV !== 'test') {
                console.warn('[LOGIN] Échec contrôle sécurité terminal (repli non bloquant):', devSecErr);
            }
        }

        if (deviceEval && !deviceEval.allowed) {
            if (deviceEval.updateRecommended) {
                res.setHeader('X-Update-Recommended', 'true');
            }
            return res.status(deviceEval.httpStatus || 403).json({
                code: deviceEval.errorCode || 'DEVICE_POLICY_DENIED',
                message: deviceEval.errorMessage || "Connexion refusée par la politique de sécurité des terminaux.",
                update_recommended: deviceEval.updateRecommended,
            });
        }
        if (deviceEval?.updateRecommended) {
            res.setHeader('X-Update-Recommended', 'true');
        }

        // Étape 2FA SuperAdmin : si activée, ne jamais émettre de session ni de JWT avant validation du 2e facteur
        if (isSuperAdmin) {
            const saTwoFactor = await getSuperAdminTwoFactorRecord(user.id).catch(() => null);
            if (saTwoFactor?.enabled) {
                const loginIp = extractClientIp(req);
                const challenge = await createLoginTwoFactorChallenge({
                    userId: user.id,
                    method: saTwoFactor.method,
                    ipAddress: loginIp,
                    loginContext: {
                        domain: currentDomain || 'SYSTEM',
                        isAlerteLogin,
                        isSupervisorRole,
                        lat: (req.body as any)?.lat ? parseFloat((req.body as any).lat) : null,
                        lon: (req.body as any)?.lon ? parseFloat((req.body as any).lon) : null,
                    },
                });
                if (saTwoFactor.method === 'email' && challenge.emailOtpCode && user.email) {
                    const recipientName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
                    void sendTwoFactorOtpEmail({
                        toEmail: user.email,
                        recipientName: recipientName || undefined,
                        code: challenge.emailOtpCode,
                        ttlMinutes: Math.max(1, Math.round(challenge.expiresInSeconds / 60)),
                        purpose: 'login',
                        ipAddress: loginIp,
                    }).catch((mailErr) => {
                        console.error('[LOGIN-2FA] Échec envoi OTP 2FA e-mail:', mailErr);
                    });
                }
                return res.status(200).json({
                    requiresTwoFactor: true,
                    method: saTwoFactor.method,
                    challengeToken: challenge.challengeToken,
                    maskedEmail: user.email ? maskEmailForAlert(user.email) : null,
                    expiresInSeconds: challenge.expiresInSeconds,
                    message:
                        saTwoFactor.method === 'email'
                            ? 'Code de vérification 2FA envoyé par e-mail (valable 5 minutes).'
                            : "Saisissez le code à 6 chiffres de votre application d'authentification.",
                });
            }
        }

        // Générer un identifiant unique + carte d'URLs opaques pour cette connexion
        const sessionToken = crypto.randomUUID();
        const sessionRouteMap = generateSessionRouteMap();
        if (req.session && (req.session as any).user && typeof req.session.regenerate === 'function') {
            await new Promise<void>((resolve) => {
                req.session.regenerate(() => resolve());
            });
        }

        // Rétrocompatibilité APK Alerte non encore mis à jour par OTA :
        // après validation stricte de l'affectation ALERTE dans user_domains,
        // exposer isDefaultRole=true uniquement pour les agents Standard sur ALERTE.
        const effectiveIsDefaultRole = Boolean(isAlerteLogin && !isSupervisorRole && !isSuperAdmin);

        // Assurer que req.session.user est typé correctement et peuplé avec les champs de SessionUser
        // Note: SessionUser est défini globalement via module augmentation dans server/index.ts
        (req.session as any).routeMap = sessionRouteMap;
        req.session.user = {
            id: user.id,
            publicId: (user as any).publicId ?? null,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            phone: user.phone,
            matricule: user.matricule,
            serviceLocation: user.serviceLocation,
            role: normalizedRole as 'admin' | 'hunter' | 'agent' | 'sub-agent' | 'hunting-guide',
            region: user.region,
            // Exposer uniquement le champ canonique de la base (et jamais un placeholder '-' pour un Agent Régional)
            departement:
                normalizedRole === 'agent'
                    ? null
                    : (String((user as any).departement || '').trim() === '-' ? null : ((user as any).departement ?? null)),
            // Inclure hunterId pour les utilisateurs avec le rôle hunter
            hunterId: (user as any).hunterId ?? null,
            guideId: resolvedGuideId,
            sid: sessionToken,
            isSuperAdmin,
            isDefaultRole: effectiveIsDefaultRole,
            isSupervisorRole,
            createdAt: user.createdAt,
            lastLogin: loginTime,
            isActive: user.isActive,
            allow_screenshots: deviceEval?.allowScreenshots ?? false,
            client_type: deviceEval?.normalizedDeviceInfo.client_type ?? 'WEB',
            device_type: deviceEval?.normalizedDeviceInfo.device_type ?? 'WEB_BROWSER',
            device_uuid: deviceEval?.normalizedDeviceInfo.device_uuid ?? null,
            token_version: deviceEval?.tokenVersion ?? 1,
            update_recommended: deviceEval?.updateRecommended ?? false,
        } as any;

        // Paralléliser les écritures indépendantes : last_login, activation session unique (Redis+PG), insertion active_sessions
        const loginIp = extractClientIp(req);
        const userAgent = req.headers['user-agent'] || 'Unknown';
        const lat = (req.body as any)?.lat ? parseFloat((req.body as any).lat) : null;
        const lon = (req.body as any)?.lon ? parseFloat((req.body as any).lon) : null;
        const domain = currentDomain || 'SYSTEM';
        const routeMapJson = JSON.stringify(sessionRouteMap);

        await Promise.all([
            activateSingleUserSession({
                userId: user.id,
                newSid: sessionToken,
                routeMap: sessionRouteMap,
                lastLogin: loginTime,
            }).catch((singleErr) => {
                console.error('[LOGIN] Erreur activation session unique:', singleErr);
            }),
            db.execute(sql`
                INSERT INTO active_sessions (
                    user_id, session_token, ip_address, user_agent,
                    device_info, lat, lon, domain, is_active, route_map, created_at, last_activity
                ) VALUES (
                    ${user.id}, ${sessionToken}, ${loginIp}, ${userAgent},
                    ${userAgent}, ${lat !== null && !isNaN(lat) ? lat : null}, ${lon !== null && !isNaN(lon) ? lon : null},
                    ${domain}, true, ${routeMapJson}::jsonb, NOW(), NOW()
                )
                ON CONFLICT (session_token) DO UPDATE SET
                    user_id = EXCLUDED.user_id,
                    ip_address = EXCLUDED.ip_address,
                    user_agent = EXCLUDED.user_agent,
                    device_info = EXCLUDED.device_info,
                    lat = EXCLUDED.lat,
                    lon = EXCLUDED.lon,
                    domain = EXCLUDED.domain,
                    is_active = true,
                    blocked_reason = NULL,
                    route_map = EXCLUDED.route_map,
                    last_activity = NOW()
            `).catch((insertErr) => {
                console.error("[LOGIN] Erreur lors de l'insertion dans active_sessions:", insertErr);
            }),
        ]);

        disconnectReplacedUserSockets(
            (req.app as any)?.io,
            (req.app as any)?.userSockets,
            user.id,
            sessionToken,
            {
                code: 'SESSION_REPLACED',
                reason: 'replaced_by_new_login',
                message:
                    "Vous avez été déconnecté car votre compte vient d'être ouvert sur un autre appareil ou navigateur.",
            }
        );

        // Journalisation d'audit non bloquante
        void storage.createHistory({
            userId: user.id,
            operation: 'login',
            entityType: 'auth',
            entityId: user.id,
            details: `Connexion réussie - Utilisateur: ${user.username} - IP: ${loginIp}`,
        }).catch((e) => {
            console.warn("[LOGIN] Erreur lors de l'enregistrement de l'historique de connexion:", e);
        });

        const { disabledKeys: disabledNavKeys, lockedKeys: lockedNavKeys } = await resolveDisabledNavKeysForUser({
            id: user.id,
            role: user.role,
            isSuperAdmin,
            territorialScope,
        }).catch(() => ({ disabledKeys: [] as string[], lockedKeys: [] as string[], roleKey: '' }));

        const PERSISTENT_CLIENT_SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
        const loginClientType = deviceEval?.normalizedDeviceInfo.client_type ?? 'WEB';
        const isPersistentClient =
            loginClientType === 'APK' ||
            loginClientType === 'DESKTOP' ||
            detectClientChannel(req).channel !== 'web';
        if (req.session?.cookie) {
            req.session.cookie.maxAge = isPersistentClient
                ? PERSISTENT_CLIENT_SESSION_MAX_AGE_MS
                : getSessionMaxAgeMs();
        }
        req.session.save((err) => {
            if (err) {
                console.error('[LOGIN] Erreur lors de la sauvegarde de la session:', err);
                return res.status(500).json({ message: "Erreur lors de la sauvegarde de la session" });
            }
            // Générer un token JWT pour les appels API côté client
            try {
                // Inclure hunterId et sid dans le token pour la session unique
                const tokenPayload: any = {
                    id: user.id,
                    publicId: (user as any).publicId ?? null,
                    role: String((user as any).role || ''),
                    region: (user as any).region,
                    isSuperAdmin,
                    sid: sessionToken,
                    client_type: deviceEval?.normalizedDeviceInfo.client_type ?? 'WEB',
                    device_type: deviceEval?.normalizedDeviceInfo.device_type ?? 'WEB_BROWSER',
                    device_uuid: deviceEval?.normalizedDeviceInfo.device_uuid ?? null,
                    allow_screenshots: deviceEval?.allowScreenshots ?? false,
                    token_version: deviceEval?.tokenVersion ?? 1,
                    update_recommended: deviceEval?.updateRecommended ?? false,
                };

                if ((user as any).hunterId) {
                    tokenPayload.hunterId = (user as any).hunterId;
                }
                if (resolvedGuideId) {
                    tokenPayload.guideId = resolvedGuideId;
                }

                const token = storage.generateAuthToken(tokenPayload);
                const { password: _pwd, activeSessionId: _activeSessionId, ...safeUser } = user as any;
                return res.json({
                    message: "Connexion réussie",
                    update_recommended: deviceEval?.updateRecommended ?? false,
                    user: {
                        ...safeUser,
                        guideId: resolvedGuideId ?? safeUser.guideId ?? null,
                        isSuperAdmin,
                        isDefaultRole: effectiveIsDefaultRole,
                        isSupervisorRole,
                        grade: agentGrade,
                        genre: agentGenre,
                        roleMetierCode: userRoleMetierCode,
                        roleMetierLabel: userRoleMetierLabel,
                        territorialScope,
                        pilotageDomains,
                        disabledNavKeys,
                        lockedNavKeys,
                        allow_screenshots: deviceEval?.allowScreenshots ?? false,
                    },
                    token,
                    routeMap: sessionRouteMap,
                });
            } catch (tokErr) {
                console.warn('[LOGIN] Impossible de générer le token JWT, on renvoie sans token:', tokErr);
                const { password: _pwd3, activeSessionId: _asi3, ...safeUser } = user as any;
                return res.json({
                    message: "Connexion réussie",
                    user: {
                        ...safeUser,
                        isSuperAdmin,
                        isDefaultRole: effectiveIsDefaultRole,
                        isSupervisorRole,
                        disabledNavKeys,
                        lockedNavKeys,
                    },
                    routeMap: sessionRouteMap,
                });
            }
        });
    }
} catch (error) {
        console.error("Erreur lors de la connexion:", error);
        res.status(500).end();
    }
};

export const register = async (req: Request, res: Response) => {
    try {
        // Ne jamais journaliser req.body brut (contient le mot de passe en clair)
        console.log('[REGISTER] Tentative d\'inscription pour:', typeof req.body?.username === 'string' ? req.body.username : 'inconnu');

        // Vérifier côté serveur que l'auto-inscription publique est bien activée pour ce domaine
        const rawDomainHeader = req.headers['x-domain'];
        const domainFromHeader = Array.isArray(rawDomainHeader) ? rawDomainHeader[0] : rawDomainHeader;
        const targetDomain = String((req.body as any)?.domain || domainFromHeader || 'CHASSE').trim() || 'CHASSE';
        const regChannel = detectClientChannel(req).channel;
        const regPolicy = await isDomainSelfRegistrationAllowed(targetDomain, regChannel);
        if (!regPolicy.allowed) {
            console.warn(`[REGISTER] Auto-inscription bloquée pour le domaine ${regPolicy.domaineName || targetDomain} (${regPolicy.reason})`);
            return res.status(403).json({
                message: regPolicy.reason === 'DOMAIN_INACTIVE'
                    ? `Le domaine ${regPolicy.domaineName || targetDomain} est actuellement désactivé.`
                    : `L'auto-inscription publique est désactivée pour le domaine ${regPolicy.domaineName || targetDomain}. Veuillez vous rapprocher d'un agent habilité.`,
                code: regPolicy.reason || 'SELF_REGISTRATION_DISABLED',
                domain: regPolicy.domaineName || targetDomain,
            });
        }

        // Valider les données d'entrée de manière sûre pour exposer les erreurs Zod clairement
        const parsed = registerSchema.safeParse(req.body);
        if (!parsed.success) {
            const issues = parsed.error.issues?.map((i) => ({
                path: i.path.join('.'),
                message: i.message,
                code: i.code,
            })) || [];
            console.warn('[REGISTER] Validation échouée:', issues);
            return res.status(400).json({ message: "Validation invalide", errors: issues });
        }

        const { username, email, password } = parsed.data;
        const firstName = parsed.data.firstName || '';
        const lastName = parsed.data.lastName || '';
        // Sécurité : l'auto-inscription publique crée exclusivement un compte 'hunter' (zéro escalade de privilège)
        const role = 'hunter' as const;

        // Vérifier si l'utilisateur existe déjà (username)
        const existingUser = await storage.getUserByUsername(username);
        if (existingUser) {
            try {
                await ensureAccountDeletionSchema();
                const delCheck = await pg.query(
                    `SELECT deletion_requested_at, anonymized_at FROM users WHERE id = $1 LIMIT 1`,
                    [existingUser.id]
                );
                if (delCheck.rows?.[0]?.deletion_requested_at && !delCheck.rows?.[0]?.anonymized_at) {
                    return res.status(409).json({
                        message:
                            "Une demande de suppression est en cours pour ce dossier (conservation réglementaire jusqu'à clôture de la campagne). Pour réactiver votre compte, connectez-vous et cliquez sur « Demander la réactivation ».",
                        field: 'username',
                        code: 'ACCOUNT_DELETION_PENDING',
                    });
                }
            } catch {}
            console.log('[REGISTER] Nom d\'utilisateur déjà pris:', username);
            return res.status(409).json({
                message: "Ce nom d'utilisateur est déjà utilisé.",
                field: 'username',
                code: 'USERNAME_DUPLICATE',
            });
        }

        // Vérifier si l'email existe déjà
        const existingEmail = await storage.getUserByEmail(email);
        if (existingEmail) {
            try {
                await ensureAccountDeletionSchema();
                const delCheck = await pg.query(
                    `SELECT deletion_requested_at, anonymized_at FROM users WHERE id = $1 LIMIT 1`,
                    [existingEmail.id]
                );
                if (delCheck.rows?.[0]?.deletion_requested_at && !delCheck.rows?.[0]?.anonymized_at) {
                    return res.status(409).json({
                        message:
                            "Une demande de suppression est en cours pour cette adresse e-mail (conservation réglementaire jusqu'à clôture de la campagne). Pour réactiver votre compte, connectez-vous et cliquez sur « Demander la réactivation ».",
                        field: 'email',
                        code: 'ACCOUNT_DELETION_PENDING',
                    });
                }
            } catch {}
            console.log('[REGISTER] Email déjà utilisé:', email);
            return res.status(409).json({
                message: "Cette adresse email est déjà utilisée.",
                field: 'email',
                code: 'EMAIL_DUPLICATE',
            });
        }

        // Hachage du mot de passe avec bcrypt (threadpool libuv non bloquant)
        const hashedPassword = await hashPassword(password, 10);
        console.log('[REGISTER] Mot de passe haché avec bcrypt');

        // Créer l'utilisateur
        const newUser = await storage.createUser({
            publicId: crypto.randomUUID(),
            username,
            email,
            password: hashedPassword,
            firstName,
            lastName,
            role,
        });

        // Associer automatiquement le domaine CHASSE aux chasseurs inscrits afin qu'ils puissent se connecter et compléter leur profil
        if (role === 'hunter') {
            try {
                await storage.createUserDomain({
                    userId: newUser.id,
                    domain: 'CHASSE',
                    domaineId: 1,
                    role: 'hunter',
                    active: true,
                } as any);
                console.log('[REGISTER] Domaine CHASSE associé automatiquement au chasseur:', newUser.username);
            } catch (domainErr) {
                console.warn('[REGISTER] Impossible d\'associer automatiquement le domaine CHASSE:', domainErr);
            }
        }

        // Traçabilité RGPD / CDP : enregistrement horodaté du consentement lors de l'auto-inscription
        try {
            const clientIp =
                req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() ||
                req.socket?.remoteAddress ||
                '-';
            const consentAccepted = req.body?.consentAccepted !== false;
            const consentVersion = typeof req.body?.consentVersion === 'string' && req.body.consentVersion.trim()
                ? req.body.consentVersion.trim().slice(0, 32)
                : 'cdp-v1';
            const consentAt = new Date().toISOString();
            await storage.createHistory({
                userId: newUser.id,
                operation: 'rgpd_consent_recorded',
                entityType: 'auth',
                entityId: newUser.id,
                details: JSON.stringify({
                    consentAccepted,
                    consentVersion,
                    consentAt,
                    ip: clientIp,
                    channel: String(req.headers['x-client-channel'] || 'web').slice(0, 32),
                }),
            });
        } catch (consentErr) {
            console.warn('[REGISTER] Impossible de journaliser le consentement RGPD:', consentErr);
        }

        console.log('[REGISTER] Utilisateur créé avec succès:', newUser.username);
        const { password: _p, ...safeUser } = newUser as any;
        return res.status(201).json({ message: "Inscription réussie", user: safeUser });
    } catch (error: any) {
        // Distinguer les erreurs connues
        if (error?.name === 'ZodError') {
            const issues = error.issues?.map((i: any) => ({ path: i.path?.join?.('.') ?? '', message: i.message, code: i.code })) || [];
            console.warn('[REGISTER] ZodError:', issues);
            return res.status(400).json({ message: "Validation invalide", errors: issues });
        }

        // Journaliser l'erreur détaillée pour le débogage
        console.error('[REGISTER] Erreur inattendue:', error?.message || error);
        if (error?.stack) {
            console.error('[REGISTER] Stack:', error.stack);
        }

        // Utiliser 500 pour une erreur serveur et exposer le détail dans le message pour faciliter le diagnostic côté client
        const detail = String(error?.message || error);
        return res.status(500).json({ message: `Échec de l'inscription: ${detail}` });
    }
};

export const logout = async (req: Request, res: Response) => {
    try {
        let jwtDecoded: any = null;
        try {
            const authHeader = req.headers?.['authorization'];
            if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
                jwtDecoded = jwt.verify(authHeader.slice(7).trim(), getJwtSecret());
            }
        } catch {}

        const sessionUser = (req.session as any)?.user || (req.user as any) || jwtDecoded;
        const userId = sessionUser?.id ? Number(sessionUser.id) : null;
        const username = sessionUser?.username || 'Inconnu';
        const callerSid: string | null =
            (typeof sessionUser?.sid === 'string' && sessionUser.sid.trim().length > 0
                ? sessionUser.sid.trim()
                : null) ||
            req.sessionID ||
            null;
        const ip = req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket?.remoteAddress || '-';
        const reason = req.body?.reason || 'manual'; // 'manual' | 'inactivity' | 'session_expired'

        // Historique : déconnexion
        try {
            await storage.createHistory({
                userId,
                operation: reason === 'inactivity' ? 'session_expired' : 'logout',
                entityType: 'auth',
                entityId: userId || 0,
                details: `Déconnexion (${reason === 'inactivity' ? 'inactivité' : reason === 'session_expired' ? 'expiration session' : 'manuelle'}) - Utilisateur: ${username} - IP: ${ip}`,
            });

            if (userId) {
                await revokeUserActiveSession(userId, callerSid);
            }
            if (callerSid) {
                deleteCachedSessionRouteMap(callerSid);
            }

            if (callerSid) {
                await db.execute(sql`
                    UPDATE active_sessions
                    SET is_active = false, last_activity = NOW()
                    WHERE session_token = ${callerSid}
                `);
            }
            if (req.sessionID && req.sessionID !== callerSid) {
                await db.execute(sql`
                    UPDATE active_sessions
                    SET is_active = false, last_activity = NOW()
                    WHERE session_token = ${req.sessionID}
                `);
            }
        } catch (e) {
            console.error('[LOGOUT] Erreur lors de la maj active_sessions:', e);
        }

        const sessionTokenForSocket = callerSid || req.sessionID;
        const finalizeLogout = () => {
            disconnectSessionSockets(
                (req.app as any)?.io,
                (req.app as any)?.userSockets,
                sessionTokenForSocket || undefined
            );
            if (req.sessionID && req.sessionID !== sessionTokenForSocket) {
                disconnectSessionSockets(
                    (req.app as any)?.io,
                    (req.app as any)?.userSockets,
                    req.sessionID
                );
            }
            res.clearCookie('connect.sid');
            res.json({ message: "Déconnexion réussie" });
        };

        if (req.session && typeof req.session.destroy === 'function') {
            req.session.destroy((err) => {
                if (err) {
                    return res.status(500).json({ message: "Erreur lors de la déconnexion" });
                }
                finalizeLogout();
            });
        } else {
            finalizeLogout();
        }
    } catch (error) {
        console.error("Erreur lors de la déconnexion:", error);
        res.status(500).json({ message: "Erreur lors de la déconnexion" });
    }
};

// Heartbeat : le client envoie un ping toutes les minutes tant qu'il est actif
// Cela maintient la session vivante ; si le client arrête d'envoyer, la session expire naturellement
export const heartbeat = async (req: Request, res: Response) => {
    try {
        const sessionUser = (req.session as any)?.user || req.user;
        if (!sessionUser) {
            return res.status(401).json({ active: false, message: "Session expirée" });
        }

        const PERSISTENT_CLIENT_SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
        const sessionClientType = String((sessionUser as any)?.client_type || '').toUpperCase();
        const isPersistentClient =
            sessionClientType === 'APK' ||
            sessionClientType === 'DESKTOP' ||
            detectClientChannel(req).channel !== 'web';
        const maxAgeMs = isPersistentClient
            ? PERSISTENT_CLIENT_SESSION_MAX_AGE_MS
            : getSessionMaxAgeMs();
        const now = Date.now();
        const sessionToken =
            (typeof (sessionUser as any)?.sid === 'string' && (sessionUser as any).sid.trim().length > 0
                ? (sessionUser as any).sid.trim()
                : null) || req.sessionID;

        // Vérifier que la session applicative n'est pas déjà expirée/révoquée avant tout renouvellement
        // Note : l'expiration automatique par inactivité ne s'applique qu'au navigateur Web (les APK et Desktop restent connectés jusqu'à déconnexion ou révocation)
        if (sessionToken) {
            try {
                const existingRes: any = await db.execute(sql`
                    SELECT is_active, blocked_reason, last_activity
                    FROM active_sessions
                    WHERE session_token = ${sessionToken}
                    LIMIT 1
                `);
                const existing = Array.isArray(existingRes) ? existingRes[0] : existingRes?.rows?.[0];
                if (existing) {
                    const lastActivityMs = existing.last_activity
                        ? new Date(existing.last_activity).getTime()
                        : NaN;
                    const expiredByInactivity =
                        !isPersistentClient &&
                        Number.isFinite(lastActivityMs) &&
                        now - lastActivityMs > maxAgeMs;

                    if (existing.is_active === false || expiredByInactivity) {
                        if (existing.is_active !== false && expiredByInactivity) {
                            await db.execute(sql`
                                UPDATE active_sessions
                                SET is_active = false,
                                    blocked_reason = 'expired_inactivity'
                                WHERE session_token = ${sessionToken}
                                  AND is_active = true
                            `);
                            const uid = Number((sessionUser as any)?.id);
                            if (Number.isInteger(uid) && uid > 0) {
                                await revokeUserActiveSession(uid, sessionToken, { strictSidMatch: true });
                            }
                        }
                        try {
                            req.session?.destroy?.(() => {});
                            res.clearCookie('connect.sid');
                        } catch {}
                        return res.status(401).json({
                            active: false,
                            code:
                                existing.blocked_reason === 'replaced_by_new_login'
                                    ? 'SESSION_REPLACED'
                                    : 'SESSION_EXPIRED',
                            message: "Session expirée ou révoquée. Veuillez vous reconnecter.",
                        });
                    }
                }
            } catch (checkErr) {
                console.error('[HEARTBEAT] Erreur vérification active_sessions:', checkErr);
            }
        }

        // Renouvellement garanti côté cookie navigateur ET côté PostgreSQL pour les sessions actives,
        // avec fenêtre adaptative (<= min(5 min, maxAge/4)) : évite toute expiration prématurée tout en
        // évitant de réécrire la session à chaque requête ordinaire.
        const expiresAt = now + maxAgeMs;
        const refreshIntervalMs = Math.min(5 * 60 * 1000, Math.max(1_000, Math.floor(maxAgeMs / 4)));
        if (req.session && (req.session as any).user) {
            const lastRefreshAt = Number((req.session as any).lastHeartbeatAt || 0);
            if (!lastRefreshAt || now - lastRefreshAt >= refreshIntervalMs) {
                (req.session as any).lastHeartbeatAt = now;
                if (req.session.cookie) {
                    req.session.cookie.maxAge = maxAgeMs;
                }
                if (typeof req.session.touch === 'function') {
                    req.session.touch();
                }
            }
        }

        if (sessionToken) {
            const lat = (req.body as any)?.lat ? parseFloat((req.body as any).lat) : null;
            const lon = (req.body as any)?.lon ? parseFloat((req.body as any).lon) : null;

            try {
                if (lat !== null && !isNaN(lat) && lon !== null && !isNaN(lon)) {
                    await db.execute(sql`
                        UPDATE active_sessions
                        SET last_activity = NOW(), lat = ${lat}, lon = ${lon}
                        WHERE session_token = ${sessionToken}
                          AND is_active = true
                    `);
                } else {
                    await db.execute(sql`
                        UPDATE active_sessions
                        SET last_activity = NOW()
                        WHERE session_token = ${sessionToken}
                          AND is_active = true
                    `);
                }
            } catch (e) {
                console.error('[HEARTBEAT] Erreur lors de la maj active_sessions:', e);
            }
        }

        await loadPersistedSessionPolicy().catch(() => {});
        res.json({
            active: true,
            expiresAt,
            username: sessionUser.username,
            inactivityLockMs: getSessionInactivityLockMs(),
        });
    } catch (error) {
        console.error("Erreur heartbeat:", error);
        res.status(500).json({ active: false, message: "Erreur serveur" });
    }
};

export const getSessionClientConfig = async (_req: Request, res: Response) => {
    try {
        await loadPersistedSessionPolicy().catch(() => {});
        res.json({
            inactivityLockMs: getSessionInactivityLockMs(),
        });
    } catch {
        res.json({
            inactivityLockMs: getSessionInactivityLockMs(),
        });
    }
};

export const getMe = async (req: Request, res: Response) => {
    const sessionUser = (req.session?.user || req.user) as any;
    if (!sessionUser) {
        return res.status(401).json({ message: "Non authentifié" });
    }
    try {
        const userId = Number(sessionUser?.id);
        if (!userId) {
            return res.status(401).json({ message: "Non authentifié" });
        }

        await ensureRolesMetierPilotageColumns();
        const rows = await db
            .select({
                id: users.id,
                publicId: users.publicId,
                username: users.username,
                email: users.email,
                firstName: users.firstName,
                lastName: users.lastName,
                phone: users.phone,
                matricule: users.matricule,
                serviceLocation: users.serviceLocation,
                role: users.role,
                region: users.region,
                departement: users.departement,
                commune: users.commune,
                arrondissement: users.arrondissement,
                hunterId: users.hunterId,
                grade: agents.grade,
                genre: agents.genre,
                roleMetierCode: rolesMetier.code,
                roleMetierLabel: rolesMetier.labelFr,
                roleMetierIsDefault: rolesMetier.isDefault,
                roleMetierIsSupervisor: rolesMetier.isSupervisor,
                territorialScope: rolesMetier.territorialScope,
                pilotageDomains: rolesMetier.pilotageDomains,
            })
            .from(users)
            .leftJoin(agents, eq(agents.userId as any, users.id as any))
            .leftJoin(rolesMetier, eq(agents.roleMetierId as any, rolesMetier.id as any))
            .where(eq(users.id as any, userId as any))
            .limit(1);

        const u: any = rows?.[0];
        if (!u) {
            return res.status(401).json({ message: "Non authentifié" });
        }

        // Vérifier le statut SuperAdmin depuis la base (colonne users.is_super_admin OU table super_admins)
        const isSuperAdminFlag = Boolean(
            (await storage.isSuperAdmin(userId)) || sessionUser?.isSuperAdmin === true
        );

        let resolvedGuideId: number | null = sessionUser?.guideId ? Number(sessionUser.guideId) : null;
        if (String(u.role || '').toLowerCase() === 'hunting-guide' && !resolvedGuideId) {
            try {
                const gRows: any[] = await db.execute(
                    sql`SELECT id FROM hunting_guides WHERE user_id = ${userId} LIMIT 1` as any
                ) as any[];
                if (gRows?.[0]?.id) resolvedGuideId = Number(gRows[0].id);
            } catch {}
        }

        const preservedSid =
            (req.session?.user as any)?.sid ??
            (typeof sessionUser?.sid === 'string' ? sessionUser.sid : null);

        const normalizedMeRole = String(u.role || '').trim().toLowerCase().replace(/_/g, '-');
        const cleanedMeDepartement =
            normalizedMeRole === 'agent'
                ? null
                : (String(u.departement || '').trim() === '-' ? null : (u.departement ?? null));

        // Mettre à jour la session avec les dernières valeurs de la DB (en préservant isSuperAdmin et sid)
        req.session.user = {
            ...(req.session.user as any),
            id: u.id,
            publicId: u.publicId,
            username: u.username,
            email: u.email,
            firstName: u.firstName,
            lastName: u.lastName,
            phone: u.phone,
            matricule: u.matricule,
            serviceLocation: u.serviceLocation,
            isSuperAdmin: isSuperAdminFlag,
            role: normalizedMeRole,
            region: u.region,
            departement: cleanedMeDepartement,
            hunterId: u.hunterId,
            guideId: resolvedGuideId,
            ...(preservedSid ? { sid: preservedSid } : {}),
        } as any;

        const rawRouteMap =
            (req.session as any)?.routeMap ||
            (preservedSid ? await getSessionRouteMap(preservedSid) : null);
        let sessionRouteMap = rawRouteMap;
        if (rawRouteMap) {
            const { routeMap: filled, changed } = backfillSessionRouteMap(rawRouteMap);
            sessionRouteMap = filled;
            if (changed && req.session) {
                (req.session as any).routeMap = filled;
            }
        } else {
            sessionRouteMap = generateSessionRouteMap();
            if (req.session) {
                (req.session as any).routeMap = sessionRouteMap;
            }
            if (preservedSid) {
                setCachedSessionRouteMap(preservedSid, sessionRouteMap);
            }
        }

        const { disabledKeys: disabledNavKeys, lockedKeys: lockedNavKeys } = await resolveDisabledNavKeysForUser({
            id: u.id,
            role: u.role,
            isSuperAdmin: isSuperAdminFlag,
            territorialScope: u.territorialScope ?? null,
        }).catch(() => ({ disabledKeys: [] as string[], lockedKeys: [] as string[], roleKey: '' }));

        return res.json({
            id: u.id,
            publicId: u.publicId,
            username: u.username,
            email: u.email,
            firstName: u.firstName ?? null,
            lastName: u.lastName ?? null,
            phone: u.phone ?? null,
            matricule: u.matricule ?? null,
            serviceLocation: u.serviceLocation ?? null,
            isSuperAdmin: isSuperAdminFlag,
            role: normalizedMeRole,
            region: u.region ?? null,
            departement: cleanedMeDepartement,
            commune: u.commune ?? null,
            arrondissement: u.arrondissement ?? null,
            hunterId: u.hunterId ?? null,
            guideId: resolvedGuideId,
            grade: u.grade ?? null,
            genre: u.genre ?? null,
            roleMetierCode: u.roleMetierCode ?? null,
            roleMetierLabel: u.roleMetierLabel ?? null,
            isDefaultRole: Boolean(
                sessionUser?.isDefaultRole ||
                (String((req.headers as any)['x-domain'] || '').trim().toUpperCase() === 'ALERTE' &&
                    !u.roleMetierIsSupervisor &&
                    !isSuperAdminFlag)
            ),
            isSupervisorRole: !!u.roleMetierIsSupervisor,
            territorialScope: u.territorialScope ?? null,
            pilotageDomains: Array.isArray(u.pilotageDomains) ? u.pilotageDomains : [],
            disabledNavKeys,
            lockedNavKeys,
            ...(sessionRouteMap ? { routeMap: sessionRouteMap } : {}),
        });
    } catch (e: any) {
        return res.status(500).json({ message: e?.message || 'Erreur serveur' });
    }
};

/**
 * Export portable RGPD / CDP (Loi sénégalaise n° 2008-12) des données personnelles
 * strictement limité au compte authentifié (zéro fuite de mot de passe, jeton ou secret).
 */
export const exportMyPersonalData = async (req: Request, res: Response) => {
    const sessionUser = ((req.session as any)?.user || (req as any).user) as any;
    const userId = Number(sessionUser?.id);
    if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(401).json({ message: "Non authentifié" });
    }
    try {
        const accountRows = await db
            .select({
                id: users.id,
                publicId: users.publicId,
                username: users.username,
                email: users.email,
                firstName: users.firstName,
                lastName: users.lastName,
                phone: users.phone,
                matricule: users.matricule,
                serviceLocation: users.serviceLocation,
                role: users.role,
                region: users.region,
                departement: users.departement,
                commune: users.commune,
                arrondissement: users.arrondissement,
                hunterId: users.hunterId,
                createdAt: users.createdAt,
            })
            .from(users)
            .where(eq(users.id as any, userId as any))
            .limit(1);

        const account = accountRows[0];
        if (!account) {
            return res.status(404).json({ message: "Compte introuvable" });
        }

        const hunterId = account.hunterId ? Number(account.hunterId) : null;
        const [userDomainsRows, hunterRecord, permitsList, permitRequestsList, huntingReportsList, historyRows] =
            await Promise.all([
                storage.getUserDomainsByUserId(userId).catch(() => []),
                hunterId ? storage.getHunter(hunterId).catch(() => null) : Promise.resolve(null),
                hunterId ? storage.getPermitsByHunterId(hunterId).catch(() => []) : Promise.resolve([]),
                hunterId
                    ? storage.getPermitRequestsByHunterId(hunterId).catch(() => [])
                    : storage.getPermitRequestsByUserId(userId).catch(() => []),
                hunterId ? storage.getHuntingReportsByHunterId(hunterId).catch(() => []) : Promise.resolve([]),
                db
                    .execute(
                        sql`SELECT id, operation, entity_type, entity_id, details, created_at
                            FROM history
                            WHERE user_id = ${userId}
                            ORDER BY created_at DESC
                            LIMIT 100`
                    )
                    .then((r: any) => (Array.isArray(r) ? r : r?.rows || []))
                    .catch(() => []),
            ]);

        // Exclure tout blob binaire éventuellement présent sur hunterRecord
        let safeHunter: Record<string, unknown> | null = null;
        if (hunterRecord && typeof hunterRecord === 'object') {
            safeHunter = {
                id: (hunterRecord as any).id,
                firstName: (hunterRecord as any).firstName ?? null,
                lastName: (hunterRecord as any).lastName ?? null,
                dateOfBirth: (hunterRecord as any).dateOfBirth ?? null,
                idNumber: (hunterRecord as any).idNumber ?? null,
                phone: (hunterRecord as any).phone ?? null,
                address: (hunterRecord as any).address ?? null,
                profession: (hunterRecord as any).profession ?? null,
                category: (hunterRecord as any).category ?? null,
                region: (hunterRecord as any).region ?? null,
                zone: (hunterRecord as any).zone ?? null,
                nationality: (hunterRecord as any).nationality ?? null,
                isActive: (hunterRecord as any).isActive ?? null,
                createdAt: (hunterRecord as any).createdAt ?? null,
            };
        }

        const exportPayload = {
            exportedAt: new Date().toISOString(),
            legalBasis: "Loi sénégalaise n° 2008-12 (CDP) et RGPD - Droit d'accès et de portabilité",
            account,
            domains: Array.isArray(userDomainsRows)
                ? userDomainsRows.map((d: any) => ({
                    domain: d.domain ?? d.code ?? null,
                    role: d.role ?? null,
                    active: d.active ?? true,
                }))
                : [],
            hunterProfile: safeHunter,
            permits: Array.isArray(permitsList)
                ? permitsList.map((p: any) => ({
                    id: p.id,
                    permitNumber: p.permitNumber,
                    status: p.status,
                    type: p.type,
                    issueDate: p.issueDate,
                    expiryDate: p.expiryDate,
                    price: p.price,
                }))
                : [],
            permitRequests: Array.isArray(permitRequestsList)
                ? permitRequestsList.map((pr: any) => ({
                    id: pr.id,
                    status: pr.status,
                    permitType: pr.permitType,
                    region: pr.region,
                    createdAt: pr.createdAt,
                }))
                : [],
            huntingReports: Array.isArray(huntingReportsList)
                ? huntingReportsList.map((hr: any) => ({
                    id: hr.id,
                    reportDate: hr.reportDate,
                    location: hr.location,
                    createdAt: hr.createdAt,
                }))
                : [],
            recentHistory: historyRows,
        };

        // Traçabilité de l'export RGPD
        try {
            const clientIp = extractClientIp(req);
            await storage.createHistory({
                userId,
                operation: 'rgpd_data_export',
                entityType: 'auth',
                entityId: userId,
                details: `Export portable RGPD / CDP demandé par ${account.username} - IP: ${clientIp}`,
            });
        } catch {}

        res.setHeader('Cache-Control', 'no-store');
        const downloadFlag = String(req.query?.download || '').toLowerCase();
        if (downloadFlag === '1' || downloadFlag === 'true') {
            const safeName = String(account.username || `user_${userId}`).replace(/[^a-zA-Z0-9._-]/g, '_');
            const datePart = new Date().toISOString().slice(0, 10);
            res.setHeader(
                'Content-Disposition',
                `attachment; filename="scodi-donnees-personnelles-${safeName}-${datePart}.json"`
            );
        }
        return res.status(200).json(exportPayload);
    } catch (e: any) {
        console.error('[AUTH] Erreur export RGPD /me/export:', e);
        return res.status(500).json({ message: "Erreur lors de l'export des données personnelles" });
    }
};

// Vérifier la disponibilité d'un nom d'utilisateur (public)
export const checkUsername = async (req: Request, res: Response) => {
    try {
        const isSignedIn = Boolean((req.session as any)?.user || (req as any).user);
        if (!isSignedIn) {
            const domain = resolveAuthDomain(req);
            const policy = await isDomainSelfRegistrationAllowed(domain, detectClientChannel(req).channel);
            if (!policy.allowed) {
                return res.status(403).json({ message: 'Vérification indisponible.' });
            }
        }
        const u = String(req.query.u || '').trim();
        if (!u) return res.status(400).json({ message: "Paramètre 'u' requis" });
        const existing = await storage.getUserByUsername(u);
        return res.json({ available: !existing });
    } catch (error) {
        console.error('[CHECK USERNAME] Erreur:', error);
        return res.status(500).json({ message: "Erreur lors de la vérification du nom d'utilisateur" });
    }
};

// Vérifier la disponibilité d'un email (protégé contre l'énumération si auto-inscription fermée)
export const checkEmail = async (req: Request, res: Response) => {
    try {
        const isSignedIn = Boolean((req.session as any)?.user || (req as any).user);
        if (!isSignedIn) {
            const domain = resolveAuthDomain(req);
            const policy = await isDomainSelfRegistrationAllowed(domain, detectClientChannel(req).channel);
            if (!policy.allowed) {
                return res.status(403).json({ message: 'Vérification indisponible.' });
            }
        }
        const e = String(req.query.e || '').trim();
        if (!e) return res.status(400).json({ message: "Paramètre 'e' requis" });
        const existing = await storage.getUserByEmail(e);
        return res.json({ available: !existing });
    } catch (error) {
        console.error('[CHECK EMAIL] Erreur:', error);
        return res.status(500).json({ message: "Erreur lors de la vérification de l'email" });
    }
};

// Vérifier le mot de passe de l'utilisateur courant (utile pour les actions critiques)
export const verifyPassword = async (req: Request, res: Response) => {
    console.log(`[AUTH] Tentative de vérification du mot de passe pour l'utilisateur: ${req.session?.user?.username || 'Inconnu'}`);
    try {
        const { password } = req.body;
        const sessionUser = ((req.session as any)?.user || req.user) as any;

        if (!sessionUser || !sessionUser.id) {
            return res.status(401).json({ message: "Non authentifié" });
        }
        if (!password) {
            return res.status(400).json({ message: "Mot de passe requis" });
        }

        const user = await storage.getUser(sessionUser.id);
        if (!user) {
            return res.status(401).json({ message: "Utilisateur non trouvé" });
        }

        const isBcryptHash = (value: string | null | undefined): boolean => {
            if (!value) return false;
            return (/^\$2[aby]\$/.test(value) && value.length >= 59 && value.length <= 64);
        };

        let passwordOk = false;
        if (isBcryptHash(user.password)) {
            passwordOk = await comparePassword(password, user.password as string);
        } else {
            passwordOk = (password === user.password);
        }

        if (!passwordOk) {
            return res.status(401).json({ message: "Mot de passe incorrect" });
        }

        return res.json({ success: true });
    } catch (error) {
        console.error('[VERIFY PASSWORD] Erreur:', error);
        return res.status(500).json({ message: "Erreur lors de la vérification du mot de passe" });
    }
};

export const getActiveSessions = async (req: Request, res: Response) => {
    try {
        const currentUser: any = req.user;
        const role = String(currentUser?.role || '').toLowerCase();
        if (!['admin', 'superadmin', 'super_admin'].includes(role) && !currentUser?.isSuperAdmin) {
            return res.status(403).json({ message: 'Accès refusé' });
        }
        const query = sql.raw(`
            SELECT
                s.id,
                s.user_id as "userId",
                s.ip_address as "ipAddress",
                s.user_agent as "userAgent",
                s.device_info as "deviceId",
                s.lat,
                s.lon,
                s.domain,
                s.created_at as "createdAt",
                s.last_activity as "lastActivity",
                s.is_active as "isActive",
                s.blocked_reason as "blockedReason",
                u.username as "username",
                u.email as "email",
                u.matricule as "agentMatricule",
                COALESCE(NULLIF(TRIM(a.prenom), ''), NULLIF(TRIM(u.first_name), ''), NULLIF(TRIM(h.first_name), '')) as "agentPrenom",
                COALESCE(NULLIF(TRIM(a.nom), ''), NULLIF(TRIM(u.last_name), ''), NULLIF(TRIM(h.last_name), '')) as "agentNom",
                u.role
            FROM active_sessions s
            LEFT JOIN users u ON s.user_id = u.id
            LEFT JOIN agents a ON u.id = a.user_id
            LEFT JOIN hunters h ON u.hunter_id = h.id
            ORDER BY s.last_activity DESC NULLS LAST
            LIMIT 500
        `);
        const sessions = await db.execute(query);
        return res.status(200).json(sessions);
    } catch (error) {
        console.error('[AUTH] Erreur dans getActiveSessions:', error);
        return res.status(500).json({ message: "Erreur lors de la récupération des sessions" });
    }
};

export const deleteActiveSession = async (req: Request, res: Response) => {
    try {
        const currentUser: any = req.user;
        const role = String(currentUser?.role || '').toLowerCase();
        if (!['admin', 'superadmin', 'super_admin'].includes(role) && !currentUser?.isSuperAdmin) {
            return res.status(403).json({ message: 'Accès refusé' });
        }
        const idNum = Number(req.params.id);
        if (!Number.isInteger(idNum) || idNum <= 0) {
            return res.status(400).json({ message: 'Session invalide' });
        }
        const existingRes = await pg.query(
            'SELECT user_id, session_token, is_active FROM active_sessions WHERE id = $1 LIMIT 1',
            [idNum]
        );
        const existingRow = existingRes?.rows?.[0];
        await db.execute(sql`DELETE FROM active_sessions WHERE id = ${idNum}` as any);
        if (existingRow?.user_id && existingRow?.session_token && existingRow?.is_active) {
            await revokeUserActiveSession(Number(existingRow.user_id), String(existingRow.session_token));
            disconnectSessionSockets(
                (req.app as any)?.io,
                (req.app as any)?.userSockets,
                String(existingRow.session_token)
            );
        }
        return res.status(200).json({ ok: true, deletedId: idNum });
    } catch (error) {
        console.error('[AUTH] Erreur dans deleteActiveSession:', error);
        return res.status(500).json({ message: 'Erreur lors de la suppression de la session' });
    }
};

export const bulkDeleteActiveSessions = async (req: Request, res: Response) => {
    try {
        const currentUser: any = req.user;
        const role = String(currentUser?.role || '').toLowerCase();
        if (!['admin', 'superadmin', 'super_admin'].includes(role) && !currentUser?.isSuperAdmin) {
            return res.status(403).json({ message: 'Accès refusé' });
        }
        const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
        const ids = rawIds.map((v: any) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0);
        if (ids.length === 0) {
            return res.status(400).json({ message: 'Aucune session sélectionnée' });
        }
        const existingRes = await pg.query(
            'SELECT user_id, session_token, is_active FROM active_sessions WHERE id = ANY($1::int[])',
            [ids]
        );
        const idList = sql.join(ids.map((id: number) => sql`${id}`), sql`, `);
        await db.execute(sql`DELETE FROM active_sessions WHERE id IN (${idList})` as any);
        for (const row of existingRes?.rows || []) {
            if (row?.user_id && row?.session_token && row?.is_active) {
                await revokeUserActiveSession(Number(row.user_id), String(row.session_token));
                disconnectSessionSockets(
                    (req.app as any)?.io,
                    (req.app as any)?.userSockets,
                    String(row.session_token)
                );
            }
        }
        return res.status(200).json({ ok: true, deletedCount: ids.length });
    } catch (error) {
        console.error('[AUTH] Erreur dans bulkDeleteActiveSessions:', error);
        return res.status(500).json({ message: 'Erreur lors de la suppression des sessions' });
    }
};

const forgotPasswordSchema = z
    .object({
        email: z.string().trim().max(180).optional(),
        identifier: z.string().trim().max(180).optional(),
        domain: z.string().trim().max(80).optional(),
    })
    .refine((d) => Boolean((d.identifier || d.email || '').trim()), {
        message: 'Veuillez saisir votre identifiant ou votre adresse e-mail',
    });

const verifyResetOtpSchema = z
    .object({
        email: z.string().trim().max(180).optional(),
        identifier: z.string().trim().max(180).optional(),
        code: z.string().trim().regex(/^\d{6}$/, 'Le code de vérification doit contenir exactement 6 chiffres'),
        domain: z.string().trim().max(80).optional(),
    })
    .refine((d) => Boolean((d.identifier || d.email || '').trim()), {
        message: 'Identifiant ou adresse e-mail requis',
    });

const resetPasswordSchema = z
    .object({
        resetToken: z.string().trim().min(10).optional(),
        email: z.string().trim().email('Veuillez saisir une adresse e-mail valide').optional(),
        code: z.string().trim().regex(/^\d{6}$/, 'Le code de vérification doit contenir exactement 6 chiffres').optional(),
        newPassword: z
            .string()
            .min(6, 'Le nouveau mot de passe doit contenir au moins 6 caractères')
            .max(128, 'Le mot de passe ne peut pas dépasser 128 caractères'),
        domain: z.string().trim().max(80).optional(),
    })
    .refine((d) => Boolean(d.resetToken || (d.email && d.code)), {
        message: 'Code de vérification ou jeton de réinitialisation requis',
    });

const GENERIC_FORGOT_PASSWORD_MESSAGE =
    "Si un compte correspond à cet identifiant ou cette adresse e-mail, un code de vérification à 6 chiffres vient d'être envoyé (valable 15 minutes).";

function resolveAuthDomain(req: Request, bodyDomain?: string): string {
    const raw =
        (typeof bodyDomain === 'string' && bodyDomain.trim()) ||
        (typeof req.headers['x-domain'] === 'string' && req.headers['x-domain'].trim()) ||
        'CHASSE';
    return raw.toUpperCase();
}

async function lookupAccountForPasswordReset(rawIdentifierOrEmail: string): Promise<{
    id: number;
    email: string | null;
    username: string;
    first_name: string | null;
    last_name: string | null;
    is_active: boolean | null;
    is_suspended: boolean | null;
    is_super_admin: boolean | null;
    password_reset_count: number | null;
} | undefined> {
    const norm = normalizeResetEmail(rawIdentifierOrEmail);
    if (!norm) return undefined;
    const isEmailLike = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(norm);
    const res = isEmailLike
        ? await pg.query(
              `SELECT id, email, username, first_name, last_name, is_active, is_suspended, COALESCE(is_super_admin, FALSE) AS is_super_admin, COALESCE(password_reset_count, 0) AS password_reset_count
               FROM users
               WHERE LOWER(TRIM(email)) = $1
               ORDER BY id ASC
               LIMIT 1`,
              [norm],
          )
        : await pg.query(
              `SELECT id, email, username, first_name, last_name, is_active, is_suspended, COALESCE(is_super_admin, FALSE) AS is_super_admin, COALESCE(password_reset_count, 0) AS password_reset_count
               FROM users
               WHERE LOWER(TRIM(username)) = $1
                  OR LOWER(TRIM(COALESCE(matricule, ''))) = $1
                  OR LOWER(TRIM(COALESCE(email, ''))) = $1
               ORDER BY id ASC
               LIMIT 1`,
              [norm],
          );
    return res?.rows?.[0];
}

export const forgotPassword = async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
        const parsed = forgotPasswordSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Identifiant ou adresse e-mail invalide',
            });
        }

        const rawInput = String(parsed.data.identifier || parsed.data.email || '').trim();
        const domain = resolveAuthDomain(req, parsed.data.domain);
        const policy = await isDomainPasswordResetAllowed(domain, detectClientChannel(req).channel);
        if (!policy.allowed) {
            return res.status(403).json({
                code: policy.reason || 'PASSWORD_RESET_DISABLED',
                message:
                    policy.reason === 'DOMAIN_INACTIVE'
                        ? 'Ce domaine est actuellement inactif.'
                        : "La réinitialisation de mot de passe n'est pas activée pour ce domaine sur cet appareil.",
            });
        }

        const normalizedKey = normalizeResetEmail(rawInput);
        const clientIp = extractClientIp(req);

        const [ipLimit, idLimit] = await Promise.all([
            checkDistributedRateLimit(`pwd-reset-req:ip:${clientIp}`, 10, 15 * 60),
            checkDistributedRateLimit(`pwd-reset-req:email:${normalizedKey}`, 3, 15 * 60),
        ]);
        if (!ipLimit.allowed || !idLimit.allowed) {
            return res.status(429).json({
                message: 'Trop de demandes de réinitialisation. Veuillez patienter quelques minutes avant de réessayer.',
            });
        }

        if (!isPasswordResetSmtpConfigured()) {
            console.warn('[AUTH] forgotPassword appelé sans configuration SMTP active');
            return res.status(503).json({
                message: "Le service d'envoi d'e-mail n'est pas configuré. Contactez un administrateur.",
            });
        }

        const account = await lookupAccountForPasswordReset(rawInput);
        let maskedEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedKey)
            ? maskEmailForAlert(normalizedKey)
            : 'votre adresse e-mail enregistrée';

        if (
            account &&
            account.email &&
            account.is_active !== false &&
            account.is_suspended !== true &&
            account.is_super_admin !== true
        ) {
            maskedEmail = maskEmailForAlert(account.email);
            const otp = await issuePasswordResetOtp({
                userId: account.id,
                email: account.email,
                domain,
                ipAddress: clientIp,
            });
            const recipientName = [account.first_name, account.last_name].filter(Boolean).join(' ').trim();
            // Envoi SMTP découplé pour éviter toute fuite par temps de réponse (timing side-channel OWASP)
            void sendPasswordResetOtpEmail({
                toEmail: account.email,
                recipientName: recipientName || undefined,
                code: otp.code,
                ttlMinutes: otp.ttlMinutes,
                domainLabel: policy.domaineName || domain,
            }).catch((mailErr) => {
                console.error('[AUTH] Échec envoi e-mail OTP mot de passe oublié:', mailErr);
            });
        }

        // Temps de réponse plancher uniforme (anti-énumération temporelle)
        const elapsedMs = Date.now() - startedAt;
        if (elapsedMs < 180) {
            await new Promise((resolve) => setTimeout(resolve, 180 - elapsedMs));
        }

        return res.status(200).json({
            ok: true,
            maskedEmail,
            resendCooldownSeconds: 30,
            message: GENERIC_FORGOT_PASSWORD_MESSAGE,
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans forgotPassword:', error);
        return res.status(500).json({
            message: 'Erreur lors de la demande de réinitialisation du mot de passe',
        });
    }
};

/**
 * Étape 2 du flux OTP fluide (harmonisé avec e-CITES) :
 * Vérifie et consomme atomiquement le code à 6 chiffres puis délivre un jeton signé
 * à usage unique (`resetToken`, 10 min) lié à `password_reset_count`.
 */
export const verifyResetOtp = async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
        const parsed = verifyResetOtpSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Code de vérification invalide',
            });
        }

        const rawInput = String(parsed.data.identifier || parsed.data.email || '').trim();
        const domain = resolveAuthDomain(req, parsed.data.domain);
        const policy = await isDomainPasswordResetAllowed(domain, detectClientChannel(req).channel);
        if (!policy.allowed) {
            return res.status(403).json({
                code: policy.reason || 'PASSWORD_RESET_DISABLED',
                message:
                    policy.reason === 'DOMAIN_INACTIVE'
                        ? 'Ce domaine est actuellement inactif.'
                        : "La réinitialisation de mot de passe n'est pas activée pour ce domaine sur cet appareil.",
            });
        }

        const normalizedKey = normalizeResetEmail(rawInput);
        const clientIp = extractClientIp(req);
        const [ipLimit, idLimit] = await Promise.all([
            checkDistributedRateLimit(`pwd-reset-verify:ip:${clientIp}`, 15, 15 * 60),
            checkDistributedRateLimit(`pwd-reset-verify:email:${normalizedKey}`, 10, 15 * 60),
        ]);
        if (!ipLimit.allowed || !idLimit.allowed) {
            return res.status(429).json({
                message: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
            });
        }

        const account = await lookupAccountForPasswordReset(rawInput);
        const targetEmail = account?.email ? normalizeResetEmail(account.email) : normalizedKey;

        const otpResult =
            account?.email && account.is_super_admin !== true
                ? await verifyAndConsumePasswordResetOtp({
                      email: targetEmail,
                      code: parsed.data.code,
                  })
                : ({ ok: false, reason: 'INVALID_CODE' } as const);

        const elapsedMs = Date.now() - startedAt;
        if (elapsedMs < 180) {
            await new Promise((resolve) => setTimeout(resolve, 180 - elapsedMs));
        }

        if (!otpResult.ok || !account) {
            const failReason = !otpResult.ok && 'reason' in otpResult ? otpResult.reason : 'INVALID_CODE';
            if (failReason === 'MAX_ATTEMPTS') {
                return res.status(400).json({
                    code: 'OTP_MAX_ATTEMPTS',
                    message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
                });
            }
            if (failReason === 'EXPIRED') {
                return res.status(400).json({
                    code: 'OTP_EXPIRED',
                    message: 'Ce code a expiré. Veuillez demander un nouveau code.',
                });
            }
            return res.status(400).json({
                code: 'OTP_INVALID',
                message: 'Ce code est incorrect ou expiré.',
            });
        }

        await ensureNavMenuAndPasswordAuditSchema();
        const prcRes = await pg.query(
            `SELECT COALESCE(password_reset_count, 0) AS prc FROM users WHERE id = $1 LIMIT 1`,
            [otpResult.userId],
        );
        const prc = Number(prcRes?.rows?.[0]?.prc ?? 0);

        const resetToken = jwt.sign(
            {
                purpose: 'pwd_reset_verified',
                userId: otpResult.userId,
                email: otpResult.email,
                domain,
                prc,
            },
            getJwtSecret(),
            { expiresIn: '10m' },
        );

        return res.status(200).json({
            ok: true,
            resetToken,
            username: account.username,
            message: 'Code vérifié avec succès.',
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans verifyResetOtp:', error);
        return res.status(500).json({
            message: 'Erreur lors de la vérification du code',
        });
    }
};

export const resetPassword = async (req: Request, res: Response) => {
    try {
        const parsed = resetPasswordSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Données de réinitialisation invalides',
            });
        }

        const domain = resolveAuthDomain(req, parsed.data.domain);
        const policy = await isDomainPasswordResetAllowed(domain, detectClientChannel(req).channel);
        if (!policy.allowed) {
            return res.status(403).json({
                code: policy.reason || 'PASSWORD_RESET_DISABLED',
                message:
                    policy.reason === 'DOMAIN_INACTIVE'
                        ? 'Ce domaine est actuellement inactif.'
                        : "La réinitialisation de mot de passe n'est pas activée pour ce domaine sur cet appareil.",
            });
        }

        const clientIp = extractClientIp(req);
        let resetUserId = 0;
        let expectedPrc: number | null = null;

        if (parsed.data.resetToken) {
            const ipLimit = await checkDistributedRateLimit(`pwd-reset-confirm:ip:${clientIp}`, 15, 15 * 60);
            if (!ipLimit.allowed) {
                return res.status(429).json({
                    message: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
                });
            }
            try {
                const decoded = jwt.verify(parsed.data.resetToken, getJwtSecret()) as {
                    purpose?: string;
                    userId?: number;
                    prc?: number;
                };
                if (decoded?.purpose !== 'pwd_reset_verified' || !Number.isInteger(decoded.userId)) {
                    return res.status(400).json({
                        code: 'RESET_TOKEN_INVALID',
                        message: 'Votre session de vérification a expiré. Veuillez demander un nouveau code.',
                    });
                }
                resetUserId = Number(decoded.userId);
                expectedPrc = Number.isInteger(decoded.prc) ? Number(decoded.prc) : 0;
            } catch {
                return res.status(400).json({
                    code: 'RESET_TOKEN_EXPIRED',
                    message: 'Votre session de vérification a expiré. Veuillez demander un nouveau code.',
                });
            }
        } else {
            const email = normalizeResetEmail(parsed.data.email || '');
            const [ipLimit, emailLimit] = await Promise.all([
                checkDistributedRateLimit(`pwd-reset-verify:ip:${clientIp}`, 15, 15 * 60),
                checkDistributedRateLimit(`pwd-reset-verify:email:${email}`, 10, 15 * 60),
            ]);
            if (!ipLimit.allowed || !emailLimit.allowed) {
                return res.status(429).json({
                    message: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
                });
            }

            const otpResult = await verifyAndConsumePasswordResetOtp({
                email,
                code: parsed.data.code || '',
            });

            if (!otpResult.ok) {
                const failReason = 'reason' in otpResult ? otpResult.reason : 'INVALID_CODE';
                if (failReason === 'MAX_ATTEMPTS') {
                    return res.status(400).json({
                        code: 'OTP_MAX_ATTEMPTS',
                        message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
                    });
                }
                if (failReason === 'EXPIRED') {
                    return res.status(400).json({
                        code: 'OTP_EXPIRED',
                        message: 'Ce code a expiré. Veuillez demander un nouveau code.',
                    });
                }
                return res.status(400).json({
                    code: 'OTP_INVALID',
                    message: 'Code invalide ou expiré. Vérifiez le code reçu ou demandez-en un nouveau.',
                });
            }

            resetUserId = 'userId' in otpResult ? otpResult.userId : 0;
        }

        const targetIsSuperAdmin = await storage.isSuperAdmin(resetUserId).catch(() => false);
        if (targetIsSuperAdmin) {
            return res.status(403).json({
                code: 'SUPERADMIN_OUT_OF_BAND_ONLY',
                message: 'La réinitialisation du mot de passe SuperAdmin est verrouillée sur le Web. Utilisez la console locale hors-bande (SSH).',
            });
        }

        const hashedPassword = await hashPassword(parsed.data.newPassword);
        await ensureNavMenuAndPasswordAuditSchema();
        const updatedUserRes =
            expectedPrc !== null
                ? await pg.query(
                      `UPDATE users
                       SET password = $1,
                           password_reset_count = COALESCE(password_reset_count, 0) + 1,
                           updated_at = NOW()
                       WHERE id = $2
                         AND COALESCE(is_super_admin, FALSE) = FALSE
                         AND COALESCE(password_reset_count, 0) = $3
                       RETURNING username, email, first_name, last_name, matricule`,
                      [hashedPassword, resetUserId, expectedPrc],
                  )
                : await pg.query(
                      `UPDATE users
                       SET password = $1,
                           password_reset_count = COALESCE(password_reset_count, 0) + 1,
                           updated_at = NOW()
                       WHERE id = $2
                         AND COALESCE(is_super_admin, FALSE) = FALSE
                       RETURNING username, email, first_name, last_name, matricule`,
                      [hashedPassword, resetUserId],
                  );
        const updatedAccount = updatedUserRes?.rows?.[0] as
            | {
                  username: string;
                  email: string;
                  first_name: string | null;
                  last_name: string | null;
                  matricule: string | null;
              }
            | undefined;

        if (!updatedAccount) {
            return res.status(400).json({
                code: 'RESET_TOKEN_ALREADY_USED',
                message: 'Ce lien de vérification a déjà été utilisé ou a expiré. Demandez un nouveau code.',
            });
        }

        // Révoquer toutes les sessions actives de l'utilisateur après changement de mot de passe
        await revokeUserActiveSession(resetUserId).catch((err) => {
            console.warn('[AUTH] Révocation session post-reset échouée:', err);
        });
        disconnectReplacedUserSockets(
            (req.app as any)?.io,
            (req.app as any)?.userSockets,
            resetUserId,
            '__password_reset_revoked__',
            {
                code: 'SESSION_REVOKED',
                reason: 'password_reset',
                message: "Votre mot de passe vient d'être réinitialisé. Veuillez vous reconnecter.",
            },
        );

        // Envoyer une confirmation avec l'identifiant (SANS le mot de passe en clair - OWASP/NIST)
        if (updatedAccount?.email && updatedAccount?.username && isPasswordResetSmtpConfigured()) {
            const recipientName = [updatedAccount.first_name, updatedAccount.last_name].filter(Boolean).join(' ').trim();
            void sendPasswordChangedConfirmEmail({
                toEmail: updatedAccount.email,
                recipientName: recipientName || undefined,
                username: updatedAccount.username,
                matricule: updatedAccount.matricule,
            }).catch((mailErr) => {
                console.error('[AUTH] Échec envoi confirmation mot de passe modifié:', mailErr);
            });
        }

        return res.status(200).json({
            ok: true,
            username: updatedAccount.username,
            message: 'Votre mot de passe a été réinitialisé avec succès. Vous pouvez maintenant vous connecter.',
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans resetPassword:', error);
        return res.status(500).json({
            message: 'Erreur lors de la réinitialisation du mot de passe',
        });
    }
};

const requestEmailChangeSchema = z.object({
    newEmail: z.string().trim().email('Veuillez saisir une nouvelle adresse e-mail valide'),
    currentPassword: z.string().min(1, 'Veuillez saisir votre mot de passe actuel pour confirmer'),
    twoFactorCode: z.string().trim().max(32).optional(),
});

const confirmEmailChangeSchema = z.object({
    code: z.string().trim().regex(/^\d{6}$/, 'Le code de confirmation doit contenir exactement 6 chiffres'),
});

/** Étape 1 (Cas 2 OWASP) : Vérifie le mot de passe actuel et envoie un code OTP à 6 chiffres à la NOUVELLE adresse. */
export const requestEmailChange = async (req: Request, res: Response) => {
    try {
        const sessionUser: any = (req.session as any)?.user || (req as any).user;
        const userId = Number(sessionUser?.id);
        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(401).json({ message: 'Non authentifié' });
        }

        const parsed = requestEmailChangeSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Données invalides',
            });
        }

        // Politique Zero-Trust : l'adresse e-mail du SuperAdmin est gérée exclusivement hors-bande (SSH / AS000491_Fixi).
        const isSaRequest = Boolean(sessionUser?.isSuperAdmin) || (await storage.isSuperAdmin(userId).catch(() => false));
        if (isSaRequest) {
            return res.status(403).json({
                code: 'SUPERADMIN_OUT_OF_BAND_ONLY',
                message: "La modification de l'adresse e-mail SuperAdmin est verrouillée sur le Web. Utilisez la console locale hors-bande (AS000491_Fixi).",
            });
        }

        const clientIp = extractClientIp(req);
        const [userLimit, ipLimit] = await Promise.all([
            checkDistributedRateLimit(`email-change-req:user:${userId}`, 3, 15 * 60),
            checkDistributedRateLimit(`email-change-req:ip:${clientIp}`, 10, 15 * 60),
        ]);
        if (!userLimit.allowed || !ipLimit.allowed) {
            return res.status(429).json({
                message: 'Trop de demandes de changement d\'adresse e-mail. Veuillez patienter quelques minutes.',
            });
        }

        if (!isPasswordResetSmtpConfigured()) {
            return res.status(503).json({
                message: "Le service d'envoi d'e-mail n'est pas configuré. Contactez un administrateur.",
            });
        }

        const userRes = await pg.query(
            `SELECT id, email, password, first_name, last_name FROM users WHERE id = $1 LIMIT 1`,
            [userId],
        );
        const account = userRes?.rows?.[0] as
            | { id: number; email: string; password: string; first_name: string | null; last_name: string | null }
            | undefined;
        if (!account) {
            return res.status(404).json({ message: 'Utilisateur introuvable' });
        }

        const passwordOk = account.password
            ? await comparePassword(parsed.data.currentPassword, account.password)
            : false;
        if (!passwordOk) {
            return res.status(403).json({
                code: 'INVALID_CURRENT_PASSWORD',
                message: 'Mot de passe actuel incorrect.',
            });
        }

        const currentNorm = normalizeResetEmail(account.email);
        const newNorm = normalizeResetEmail(parsed.data.newEmail);
        if (currentNorm === newNorm) {
            return res.status(400).json({
                message: 'La nouvelle adresse e-mail doit être différente de votre adresse actuelle.',
            });
        }

        const emailCheck = await validateEmailDomainDeliverable(newNorm);
        if (!emailCheck.valid) {
            return res.status(400).json({
                code: 'INVALID_EMAIL_DOMAIN',
                message: emailCheck.message || "L'adresse e-mail saisie est invalide.",
                ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {}),
            });
        }

        const conflictRes = await pg.query(
            `SELECT id FROM users WHERE LOWER(TRIM(email)) = $1 AND id <> $2 LIMIT 1`,
            [newNorm, userId],
        );
        if (conflictRes?.rows?.[0]) {
            return res.status(409).json({
                message: "Impossible d'utiliser cette adresse e-mail. Veuillez en choisir une autre.",
            });
        }

        const otp = await issueEmailChangeOtp({
            userId,
            oldEmail: currentNorm,
            newEmail: newNorm,
            ipAddress: clientIp,
        });

        const recipientName = [account.first_name, account.last_name].filter(Boolean).join(' ').trim();
        await sendEmailChangeOtpEmail({
            toNewEmail: newNorm,
            recipientName: recipientName || undefined,
            code: otp.code,
            ttlMinutes: otp.ttlMinutes,
        });

        return res.status(200).json({
            ok: true,
            pendingEmail: newNorm,
            message:
                "Un code de confirmation à 6 chiffres vient d'être envoyé à votre nouvelle adresse e-mail (valable 15 minutes).",
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans requestEmailChange:', error);
        return res.status(500).json({
            message: "Impossible d'envoyer le code de confirmation pour le moment.",
        });
    }
};

/** Étape 2 (Cas 2 OWASP) : Valide le code OTP, applique la nouvelle adresse et notifie l'ancienne adresse. */
export const confirmEmailChange = async (req: Request, res: Response) => {
    try {
        const sessionUser: any = (req.session as any)?.user || (req as any).user;
        const userId = Number(sessionUser?.id);
        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(401).json({ message: 'Non authentifié' });
        }

        const parsed = confirmEmailChangeSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Code de confirmation invalide',
            });
        }

        // Politique Zero-Trust : refus strict hors-bande pour le compte SuperAdmin.
        const isSaConfirm = Boolean(sessionUser?.isSuperAdmin) || (await storage.isSuperAdmin(userId).catch(() => false));
        if (isSaConfirm) {
            return res.status(403).json({
                code: 'SUPERADMIN_OUT_OF_BAND_ONLY',
                message: "La modification de l'adresse e-mail SuperAdmin est verrouillée sur le Web. Utilisez la console locale hors-bande (AS000491_Fixi).",
            });
        }

        const userLimit = await checkDistributedRateLimit(`email-change-verify:user:${userId}`, 10, 15 * 60);
        if (!userLimit.allowed) {
            return res.status(429).json({
                message: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
            });
        }

        const otpResult = await verifyAndConsumeEmailChangeOtp({
            userId,
            code: parsed.data.code,
        });

        if (!otpResult.ok) {
            const reason = 'reason' in otpResult ? otpResult.reason : 'INVALID_CODE';
            if (reason === 'MAX_ATTEMPTS') {
                return res.status(400).json({
                    code: 'OTP_MAX_ATTEMPTS',
                    message: 'Trop de tentatives incorrectes. Veuillez demander un nouveau code.',
                });
            }
            if (reason === 'EXPIRED') {
                return res.status(400).json({
                    code: 'OTP_EXPIRED',
                    message: 'Ce code a expiré. Veuillez demander un nouveau code.',
                });
            }
            return res.status(400).json({
                code: 'OTP_INVALID',
                message: 'Code invalide ou expiré. Vérifiez le code reçu ou demandez-en un nouveau.',
            });
        }

        const oldEmail = 'oldEmail' in otpResult ? otpResult.oldEmail : '';
        const newEmail = 'newEmail' in otpResult ? otpResult.newEmail : '';

        let updatedAccount: { first_name: string | null; last_name: string | null; username: string } | undefined;
        try {
            const updateRes = await pg.query(
                `UPDATE users SET email = $1, updated_at = NOW() WHERE id = $2 RETURNING username, first_name, last_name`,
                [newEmail, userId],
            );
            updatedAccount = updateRes?.rows?.[0];
        } catch (dbErr: any) {
            const pgErr = dbErr?.cause ?? dbErr;
            if (pgErr?.code === '23505') {
                return res.status(409).json({
                    message: "Impossible d'utiliser cette adresse e-mail. Veuillez en choisir une autre.",
                });
            }
            throw dbErr;
        }

        if (req.session?.user && Number((req.session.user as any)?.id) === userId) {
            (req.session.user as any).email = newEmail;
        }

        // Resynchroniser agents.contact->>'email' si le compte possède une fiche agent
        await pg.query(
            `UPDATE agents
             SET contact = jsonb_set(COALESCE(contact::jsonb, '{}'::jsonb), '{email}', to_jsonb($1::text), true)
             WHERE user_id = $2`,
            [newEmail, userId],
        ).catch(() => {});

        await storage.createHistory({
            userId,
            operation: 'update',
            entityType: 'user',
            entityId: userId,
            details: `Changement d'adresse e-mail confirmé par OTP pour ${updatedAccount?.username || userId}.`,
        }).catch(() => {});

        // Notifications de sécurité envoyées à l'ANCIENNE adresse ET confirmation à la NOUVELLE adresse
        if (isPasswordResetSmtpConfigured()) {
            const recipientName = [updatedAccount?.first_name, updatedAccount?.last_name].filter(Boolean).join(' ').trim();
            if (oldEmail && oldEmail !== newEmail) {
                void sendEmailChangedAlertEmail({
                    toOldEmail: oldEmail,
                    recipientName: recipientName || undefined,
                    maskedNewEmail: maskEmailForAlert(newEmail),
                }).catch((mailErr) => {
                    console.error('[AUTH] Échec envoi alerte ancienne adresse e-mail:', mailErr);
                });
            }
            if (newEmail) {
                void sendEmailChangeConfirmedEmail({
                    toNewEmail: newEmail,
                    recipientName: recipientName || undefined,
                    username: updatedAccount?.username || undefined,
                    changedByAdmin: false,
                }).catch((mailErr) => {
                    console.error('[AUTH] Échec envoi confirmation nouvelle adresse e-mail:', mailErr);
                });
            }
        }

        return res.status(200).json({
            ok: true,
            email: newEmail,
            message:
                "Votre adresse e-mail a été mise à jour avec succès. Une confirmation a été envoyée à votre nouvelle adresse et une alerte de sécurité à l'ancienne.",
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans confirmEmailChange:', error);
        return res.status(500).json({
            message: "Erreur lors de la confirmation du changement d'adresse e-mail.",
        });
    }
};

// ============================================================================
// DOUBLE AUTHENTIFICATION (2FA) EXCLUSIVE SUPERADMIN
// ============================================================================

const verifyLoginTwoFactorSchema = z.object({
    challengeToken: z.string().trim().min(16, 'Jeton de vérification invalide').max(256),
    code: z.string().trim().min(6, 'Code de vérification invalide').max(32),
});

const resendLoginTwoFactorSchema = z.object({
    challengeToken: z.string().trim().min(16, 'Jeton de vérification invalide').max(256),
});

const setupSuperAdminTwoFactorSchema = z.object({
    method: z.enum(['totp', 'email']),
    currentPassword: z.string().min(1, 'Veuillez saisir votre mot de passe actuel'),
});

const enableSuperAdminTwoFactorSchema = z.object({
    code: z.string().trim().regex(/^\d{6}$/, 'Le code de confirmation doit contenir exactement 6 chiffres'),
});

const sensitiveTwoFactorActionSchema = z.object({
    currentPassword: z.string().min(1, 'Veuillez saisir votre mot de passe actuel'),
    code: z.string().trim().min(6, 'Veuillez saisir un code 2FA ou un code de secours valide').max(32),
});

/** Étape 2 de connexion SuperAdmin : valide le code TOTP / Email OTP / code de secours et émet la session + JWT. */
export const verifyLoginTwoFactor = async (req: Request, res: Response) => {
    try {
        const parsed = verifyLoginTwoFactorSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Code de vérification invalide',
            });
        }

        const loginIp = extractClientIp(req);
        const ipLimit = await checkDistributedRateLimit(`sa-2fa-verify:ip:${loginIp}`, 20, 15 * 60);
        if (!ipLimit.allowed) {
            return res.status(429).json({
                message: 'Trop de tentatives de vérification 2FA. Veuillez patienter quelques minutes.',
            });
        }

        const result = await verifyAndConsumeLoginTwoFactorChallenge({
            challengeToken: parsed.data.challengeToken,
            code: parsed.data.code,
        });
        if (!result.ok) {
            const reason = 'reason' in result ? result.reason : 'INVALID_CODE';
            if (reason === 'MAX_ATTEMPTS') {
                return res.status(400).json({
                    code: 'TWO_FACTOR_MAX_ATTEMPTS',
                    message: 'Trop de tentatives incorrectes. Veuillez vous reconnecter.',
                });
            }
            if (reason === 'EXPIRED' || reason === 'NOT_FOUND') {
                return res.status(400).json({
                    code: 'TWO_FACTOR_EXPIRED',
                    message: 'Session de vérification 2FA expirée. Veuillez ressaisir vos identifiants.',
                });
            }
            return res.status(400).json({
                code: 'TWO_FACTOR_INVALID',
                message: 'Code 2FA ou code de secours incorrect.',
            });
        }

        const user = await storage.getUser(result.userId);
        const isStillSuperAdmin = user
            ? Boolean((user as any).isSuperAdmin) || (await storage.isSuperAdmin(user.id).catch(() => false))
            : false;
        if (!user || !user.isActive || (user as any).isSuspended || !isStillSuperAdmin) {
            return res.status(403).json({ message: 'Compte SuperAdmin introuvable ou inactif.' });
        }

        const normalizedRole = String((user as any).role || '').toLowerCase().replace(/_/g, '-');
        let deviceEval: Awaited<ReturnType<typeof evaluateLoginDeviceSecurity>> | null = null;
        try {
            deviceEval = await evaluateLoginDeviceSecurity({
                userId: user.id,
                username: user.username,
                role: normalizedRole,
                isSuperAdmin: true,
                req,
            });
        } catch (devSecErr) {
            if (process.env.NODE_ENV !== 'test') {
                console.warn('[LOGIN-2FA] Échec contrôle sécurité terminal (repli non bloquant):', devSecErr);
            }
        }
        if (deviceEval && !deviceEval.allowed) {
            return res.status(deviceEval.httpStatus || 403).json({
                code: deviceEval.errorCode || 'DEVICE_POLICY_DENIED',
                message: deviceEval.errorMessage || 'Connexion refusée par la politique de sécurité des terminaux.',
            });
        }

        const loginTime = new Date();
        const sessionToken = crypto.randomUUID();
        const sessionRouteMap = generateSessionRouteMap();
        if (req.session && (req.session as any).user && typeof req.session.regenerate === 'function') {
            await new Promise<void>((resolve) => {
                req.session.regenerate(() => resolve());
            });
        }

        const ctx = result.loginContext || {};
        const domain = String(ctx.domain || 'SYSTEM');
        const lat = typeof ctx.lat === 'number' && Number.isFinite(ctx.lat) ? ctx.lat : null;
        const lon = typeof ctx.lon === 'number' && Number.isFinite(ctx.lon) ? ctx.lon : null;

        (req.session as any).routeMap = sessionRouteMap;
        req.session.user = {
            id: user.id,
            publicId: (user as any).publicId ?? null,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            phone: user.phone,
            matricule: user.matricule,
            serviceLocation: user.serviceLocation,
            role: normalizedRole as any,
            region: user.region,
            departement: null,
            hunterId: (user as any).hunterId ?? null,
            guideId: null,
            sid: sessionToken,
            isSuperAdmin: true,
            isDefaultRole: false,
            isSupervisorRole: false,
            createdAt: user.createdAt,
            lastLogin: loginTime,
            isActive: user.isActive,
            allow_screenshots: deviceEval?.allowScreenshots ?? false,
            client_type: deviceEval?.normalizedDeviceInfo.client_type ?? 'WEB',
            device_type: deviceEval?.normalizedDeviceInfo.device_type ?? 'WEB_BROWSER',
            device_uuid: deviceEval?.normalizedDeviceInfo.device_uuid ?? null,
            token_version: deviceEval?.tokenVersion ?? 1,
            update_recommended: deviceEval?.updateRecommended ?? false,
        } as any;

        const userAgent = req.headers['user-agent'] || 'Unknown';
        const routeMapJson = JSON.stringify(sessionRouteMap);

        await Promise.all([
            activateSingleUserSession({
                userId: user.id,
                newSid: sessionToken,
                routeMap: sessionRouteMap,
                lastLogin: loginTime,
            }).catch((singleErr) => {
                console.error('[LOGIN-2FA] Erreur activation session unique:', singleErr);
            }),
            db.execute(sql`
                INSERT INTO active_sessions (
                    user_id, session_token, ip_address, user_agent,
                    device_info, lat, lon, domain, is_active, route_map, created_at, last_activity
                ) VALUES (
                    ${user.id}, ${sessionToken}, ${loginIp}, ${userAgent},
                    ${userAgent}, ${lat}, ${lon},
                    ${domain}, true, ${routeMapJson}::jsonb, NOW(), NOW()
                )
                ON CONFLICT (session_token) DO UPDATE SET
                    user_id = EXCLUDED.user_id,
                    ip_address = EXCLUDED.ip_address,
                    user_agent = EXCLUDED.user_agent,
                    device_info = EXCLUDED.device_info,
                    lat = EXCLUDED.lat,
                    lon = EXCLUDED.lon,
                    domain = EXCLUDED.domain,
                    is_active = true,
                    blocked_reason = NULL,
                    route_map = EXCLUDED.route_map,
                    last_activity = NOW()
            `).catch(() => {}),
        ]);

        disconnectReplacedUserSockets(
            (req.app as any)?.io,
            (req.app as any)?.userSockets,
            user.id,
            sessionToken,
            {
                code: 'SESSION_REPLACED',
                reason: 'replaced_by_new_login',
                message:
                    "Vous avez été déconnecté car votre compte vient d'être ouvert sur un autre appareil ou navigateur.",
            },
        );

        void storage.createHistory({
            userId: user.id,
            operation: 'login',
            entityType: 'auth',
            entityId: user.id,
            details: `Connexion SuperAdmin 2FA (${result.usedBackupCode ? 'code de secours' : result.method}) réussie - IP: ${loginIp}`,
        }).catch(() => {});

        if (result.usedBackupCode && user.email && isPasswordResetSmtpConfigured()) {
            const recipientName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
            void sendTwoFactorSecurityAlertEmail({
                toEmail: user.email,
                recipientName: recipientName || undefined,
                action: 'backup_used',
                ipAddress: loginIp,
            }).catch(() => {});
        }

        const PERSISTENT_CLIENT_SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
        const loginClientType = deviceEval?.normalizedDeviceInfo.client_type ?? 'WEB';
        const isPersistentClient =
            loginClientType === 'APK' ||
            loginClientType === 'DESKTOP' ||
            detectClientChannel(req).channel !== 'web';
        if (req.session?.cookie) {
            req.session.cookie.maxAge = isPersistentClient
                ? PERSISTENT_CLIENT_SESSION_MAX_AGE_MS
                : getSessionMaxAgeMs();
        }

        req.session.save((err) => {
            if (err) {
                console.error('[LOGIN-2FA] Erreur sauvegarde session:', err);
                return res.status(500).json({ message: 'Erreur lors de la sauvegarde de la session' });
            }
            const token = storage.generateAuthToken({
                id: user.id,
                publicId: (user as any).publicId ?? null,
                role: String((user as any).role || ''),
                region: (user as any).region,
                isSuperAdmin: true,
                sid: sessionToken,
                client_type: deviceEval?.normalizedDeviceInfo.client_type ?? 'WEB',
                device_type: deviceEval?.normalizedDeviceInfo.device_type ?? 'WEB_BROWSER',
                device_uuid: deviceEval?.normalizedDeviceInfo.device_uuid ?? null,
                allow_screenshots: deviceEval?.allowScreenshots ?? false,
                token_version: deviceEval?.tokenVersion ?? 1,
                update_recommended: deviceEval?.updateRecommended ?? false,
            } as any);
            const { password: _pwd, activeSessionId: _asi, ...safeUser } = user as any;
            return res.json({
                message: 'Connexion réussie',
                usedBackupCode: result.usedBackupCode,
                update_recommended: deviceEval?.updateRecommended ?? false,
                user: {
                    ...safeUser,
                    isSuperAdmin: true,
                    isDefaultRole: false,
                    isSupervisorRole: false,
                    disabledNavKeys: [],
                    lockedNavKeys: [],
                    allow_screenshots: deviceEval?.allowScreenshots ?? false,
                },
                token,
                routeMap: sessionRouteMap,
            });
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans verifyLoginTwoFactor:', error);
        return res.status(500).json({ message: 'Erreur lors de la vérification 2FA.' });
    }
};

/** Renvoi d'un code OTP 2FA par e-mail pendant l'étape de connexion SuperAdmin. */
export const resendLoginTwoFactorOtp = async (req: Request, res: Response) => {
    try {
        const parsed = resendLoginTwoFactorSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ message: 'Jeton de vérification invalide.' });
        }
        const loginIp = extractClientIp(req);
        const ipLimit = await checkDistributedRateLimit(`sa-2fa-resend:ip:${loginIp}`, 5, 15 * 60);
        if (!ipLimit.allowed) {
            return res.status(429).json({ message: 'Trop de renvois demandés. Veuillez patienter quelques minutes.' });
        }
        if (!isPasswordResetSmtpConfigured()) {
            return res.status(503).json({ message: "Le service d'envoi d'e-mail n'est pas configuré." });
        }

        const resent = await resendLoginTwoFactorEmailOtp(parsed.data.challengeToken);
        if (!resent.ok) {
            return res.status(400).json({
                message: 'Session de vérification expirée. Veuillez vous reconnecter.',
            });
        }
        const user = await storage.getUser(resent.userId);
        if (!user?.email) {
            return res.status(400).json({ message: 'Adresse e-mail introuvable pour ce compte.' });
        }
        const recipientName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
        await sendTwoFactorOtpEmail({
            toEmail: user.email,
            recipientName: recipientName || undefined,
            code: resent.code,
            ttlMinutes: resent.ttlMinutes,
            purpose: 'login',
            ipAddress: loginIp,
        });
        return res.json({
            ok: true,
            message: 'Un nouveau code de vérification à 6 chiffres a été envoyé par e-mail.',
        });
    } catch (error) {
        console.error('[AUTH] Erreur dans resendLoginTwoFactorOtp:', error);
        return res.status(500).json({ message: 'Impossible de renvoyer le code 2FA pour le moment.' });
    }
};

function requireSuperAdminSessionUser(req: Request): { id: number; username: string; email: string } | null {
    const u: any = (req.session as any)?.user || (req as any).user;
    if (!u || !u.isSuperAdmin || !Number.isInteger(Number(u.id)) || Number(u.id) <= 0) {
        return null;
    }
    return { id: Number(u.id), username: String(u.username || ''), email: String(u.email || '') };
}

export const getSuperAdminTwoFactorStatusController = async (req: Request, res: Response) => {
    try {
        const sa = requireSuperAdminSessionUser(req);
        if (!sa) return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
        const status = await getSuperAdminTwoFactorStatus(sa.id);
        return res.json({
            ...status,
            smtpConfigured: isPasswordResetSmtpConfigured(),
        });
    } catch (error) {
        console.error('[AUTH] Erreur getSuperAdminTwoFactorStatus:', error);
        return res.status(500).json({ message: 'Impossible de lire le statut 2FA.' });
    }
};

export const setupSuperAdminTwoFactorController = async (req: Request, res: Response) => {
    try {
        const sa = requireSuperAdminSessionUser(req);
        if (!sa) return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
        const parsed = setupSuperAdminTwoFactorSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Paramètres invalides.' });
        }

        const userRes = await pg.query(
            `SELECT id, username, email, password, first_name, last_name FROM users WHERE id = $1 LIMIT 1`,
            [sa.id],
        );
        const account = userRes?.rows?.[0];
        if (!account) return res.status(404).json({ message: 'Compte introuvable.' });
        const okPwd = account.password ? await comparePassword(parsed.data.currentPassword, account.password) : false;
        if (!okPwd) {
            return res.status(403).json({ message: 'Mot de passe actuel incorrect.' });
        }

        if (parsed.data.method === 'email') {
            if (!account.email) {
                return res.status(400).json({ message: "Aucune adresse e-mail n'est configurée sur ce compte." });
            }
            if (!isPasswordResetSmtpConfigured()) {
                return res.status(503).json({ message: "Le service d'envoi d'e-mail (SMTP) n'est pas configuré." });
            }
        }

        const setup = await beginSuperAdminTwoFactorSetup({
            userId: sa.id,
            method: parsed.data.method,
            accountLabel: account.email || account.username || `superadmin-${sa.id}`,
        });

        if (setup.method === 'email' && setup.emailOtpCode) {
            const recipientName = [account.first_name, account.last_name].filter(Boolean).join(' ').trim();
            await sendTwoFactorOtpEmail({
                toEmail: account.email,
                recipientName: recipientName || undefined,
                code: setup.emailOtpCode,
                ttlMinutes: setup.ttlMinutes || 10,
                purpose: 'setup',
                ipAddress: extractClientIp(req),
            });
            return res.json({
                ok: true,
                method: 'email',
                maskedEmail: maskEmailForAlert(account.email),
                message: 'Un code de confirmation à 6 chiffres a été envoyé à votre adresse e-mail.',
            });
        }

        return res.json({
            ok: true,
            method: 'totp',
            secretBase32: setup.secretBase32,
            otpAuthUri: setup.otpAuthUri,
            qrDataUrl: setup.qrDataUrl,
            message: "Scannez le QR code dans Google Authenticator, Microsoft Authenticator ou Authy puis saisissez le code à 6 chiffres.",
        });
    } catch (error) {
        console.error('[AUTH] Erreur setupSuperAdminTwoFactor:', error);
        return res.status(500).json({ message: "Impossible d'initialiser la configuration 2FA." });
    }
};

export const enableSuperAdminTwoFactorController = async (req: Request, res: Response) => {
    try {
        const sa = requireSuperAdminSessionUser(req);
        if (!sa) return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
        const parsed = enableSuperAdminTwoFactorSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Code invalide.' });
        }

        const result = await confirmEnableSuperAdminTwoFactor({ userId: sa.id, code: parsed.data.code });
        if (!result.ok) {
            const reason = 'reason' in result ? result.reason : 'INVALID_CODE';
            const msg =
                reason === 'NO_PENDING_SETUP'
                    ? "Aucune configuration 2FA en attente. Relancez l'étape d'initialisation."
                    : reason === 'EXPIRED'
                      ? 'Le code a expiré. Relancez la configuration.'
                      : reason === 'MAX_ATTEMPTS'
                        ? 'Trop de tentatives incorrectes. Relancez la configuration.'
                        : 'Code à 6 chiffres incorrect. Vérifiez votre application ou votre boîte mail.';
            return res.status(400).json({ message: msg });
        }

        const clientIp = extractClientIp(req);
        const methodLabel = result.method === 'totp' ? 'Application Authenticator (TOTP)' : 'Code OTP par e-mail';
        await storage.createHistory({
            userId: sa.id,
            operation: 'update',
            entityType: 'auth',
            entityId: sa.id,
            details: `Activation du 2FA SuperAdmin (${methodLabel}) - IP: ${clientIp}`,
        }).catch(() => {});

        const user = await storage.getUser(sa.id);
        if (user?.email && isPasswordResetSmtpConfigured()) {
            const recipientName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
            void sendTwoFactorSecurityAlertEmail({
                toEmail: user.email,
                recipientName: recipientName || undefined,
                action: 'enabled',
                methodLabel,
                ipAddress: clientIp,
            }).catch(() => {});
        }

        return res.json({
            ok: true,
            enabled: true,
            method: result.method,
            backupCodes: result.backupCodes,
            message: 'Double authentification (2FA) activée avec succès. Conservez précieusement vos 8 codes de secours.',
        });
    } catch (error) {
        console.error('[AUTH] Erreur enableSuperAdminTwoFactor:', error);
        return res.status(500).json({ message: "Impossible d'activer le 2FA." });
    }
};

export const disableSuperAdminTwoFactorController = async (req: Request, res: Response) => {
    try {
        const sa = requireSuperAdminSessionUser(req);
        if (!sa) return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
        const parsed = sensitiveTwoFactorActionSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Paramètres invalides.' });
        }

        const userRes = await pg.query(
            `SELECT id, username, email, password, first_name, last_name FROM users WHERE id = $1 LIMIT 1`,
            [sa.id],
        );
        const account = userRes?.rows?.[0];
        if (!account) return res.status(404).json({ message: 'Compte introuvable.' });
        const okPwd = account.password ? await comparePassword(parsed.data.currentPassword, account.password) : false;
        if (!okPwd) {
            return res.status(403).json({ message: 'Mot de passe actuel incorrect.' });
        }

        const check = await verifySuperAdminSensitiveActionCode({ userId: sa.id, code: parsed.data.code });
        if (!check.ok) {
            return res.status(403).json({
                message: 'Code 2FA ou code de secours invalide. En mode e-mail, utilisez un de vos codes de secours pour désactiver le 2FA.',
            });
        }

        await disableSuperAdminTwoFactor(sa.id);
        const clientIp = extractClientIp(req);
        await storage.createHistory({
            userId: sa.id,
            operation: 'update',
            entityType: 'auth',
            entityId: sa.id,
            details: `Désactivation du 2FA SuperAdmin - IP: ${clientIp}`,
        }).catch(() => {});

        if (account.email && isPasswordResetSmtpConfigured()) {
            const recipientName = [account.first_name, account.last_name].filter(Boolean).join(' ').trim();
            void sendTwoFactorSecurityAlertEmail({
                toEmail: account.email,
                recipientName: recipientName || undefined,
                action: 'disabled',
                ipAddress: clientIp,
            }).catch(() => {});
        }

        return res.json({
            ok: true,
            enabled: false,
            message: 'Double authentification (2FA) désactivée. Une alerte de sécurité a été envoyée par e-mail.',
        });
    } catch (error) {
        console.error('[AUTH] Erreur disableSuperAdminTwoFactor:', error);
        return res.status(500).json({ message: 'Impossible de désactiver le 2FA.' });
    }
};

export const regenerateSuperAdminBackupCodesController = async (req: Request, res: Response) => {
    try {
        const sa = requireSuperAdminSessionUser(req);
        if (!sa) return res.status(403).json({ message: 'Accès réservé au SuperAdmin.' });
        const parsed = sensitiveTwoFactorActionSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Paramètres invalides.' });
        }

        const userRes = await pg.query(
            `SELECT id, username, email, password, first_name, last_name FROM users WHERE id = $1 LIMIT 1`,
            [sa.id],
        );
        const account = userRes?.rows?.[0];
        if (!account) return res.status(404).json({ message: 'Compte introuvable.' });
        const okPwd = account.password ? await comparePassword(parsed.data.currentPassword, account.password) : false;
        if (!okPwd) {
            return res.status(403).json({ message: 'Mot de passe actuel incorrect.' });
        }

        const check = await verifySuperAdminSensitiveActionCode({ userId: sa.id, code: parsed.data.code });
        if (!check.ok) {
            return res.status(403).json({ message: 'Code 2FA ou code de secours invalide.' });
        }

        const backupCodes = await regenerateSuperAdminBackupCodes(sa.id);
        const clientIp = extractClientIp(req);
        await storage.createHistory({
            userId: sa.id,
            operation: 'update',
            entityType: 'auth',
            entityId: sa.id,
            details: `Régénération des codes de secours 2FA SuperAdmin - IP: ${clientIp}`,
        }).catch(() => {});

        if (account.email && isPasswordResetSmtpConfigured()) {
            const recipientName = [account.first_name, account.last_name].filter(Boolean).join(' ').trim();
            void sendTwoFactorSecurityAlertEmail({
                toEmail: account.email,
                recipientName: recipientName || undefined,
                action: 'backup_regenerated',
                ipAddress: clientIp,
            }).catch(() => {});
        }

        return res.json({
            ok: true,
            backupCodes,
            message: '8 nouveaux codes de secours générés. Les anciens codes ont été révoqués.',
        });
    } catch (error) {
        console.error('[AUTH] Erreur regenerateSuperAdminBackupCodes:', error);
        return res.status(500).json({ message: 'Impossible de régénérer les codes de secours.' });
    }
};

const requestMyDeletionSchema = z.object({
    currentPassword: z.string().min(1, 'Veuillez saisir votre mot de passe actuel.'),
    reason: z.string().max(500).optional().nullable(),
});

/**
 * POST /api/auth/me/request-deletion
 * Permet à un Chasseur ou un Guide authentifié de demander la suppression de son compte.
 * - Compte sans activité réglementaire : suppression et anonymisation immédiates.
 * - Compte avec activité réglementaire : désactivation immédiate jusqu'à clôture de campagne par SuperAdmin.
 */
export const requestMyAccountDeletionController = async (req: Request, res: Response) => {
    try {
        const reqUser = (req as any).user;
        const userId = Number(reqUser?.id);
        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(401).json({ message: 'Non authentifié.' });
        }

        const parsed = requestMyDeletionSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Mot de passe actuel requis.',
            });
        }

        const userRes = await pg.query(
            `SELECT id, password, role, is_super_admin FROM users WHERE id = $1 LIMIT 1`,
            [userId]
        );
        const row = userRes.rows?.[0];
        if (!row) {
            return res.status(404).json({ message: 'Compte introuvable.' });
        }

        const roleNorm = String(row.role || '').toLowerCase();
        if (row.is_super_admin || !['hunter', 'hunting-guide', 'amodiataire'].includes(roleNorm)) {
            return res.status(403).json({
                message: 'La suppression autonome est réservée aux comptes Chasseur, Guide de chasse et Amodiataire.',
            });
        }

        const pwdOk = await verifyUserPlainPassword(row.password, parsed.data.currentPassword);
        if (!pwdOk) {
            return res.status(403).json({ message: 'Mot de passe actuel incorrect.' });
        }

        const result = await requestAccountDeletion({
            targetUserId: userId,
            reason: parsed.data.reason || null,
            io: req.app.get('io'),
            userSockets: req.app.get('userSockets'),
        });

        try {
            req.session?.destroy(() => {});
        } catch {}
        res.clearCookie('scodi_token');
        res.clearCookie('connect.sid');

        return res.json({
            ok: true,
            mode: result.mode,
            message: result.message,
        });
    } catch (error: any) {
        const status = Number(error?.status) || 500;
        console.error('[AUTH] Erreur requestMyAccountDeletionController:', error);
        return res.status(status).json({
            message: error?.message || 'Impossible de traiter la demande de suppression.',
        });
    }
};

const publicDeletionSchema = z.object({
    identifier: z.string().min(1, 'Identifiant ou adresse e-mail requis.'),
    password: z.string().min(1, 'Mot de passe requis.'),
    reason: z.string().max(500).optional().nullable(),
});

/**
 * POST /api/auth/public-account-deletion
 * Point d'entrée public conforme Google Play (/suppression-compte) pour les Chasseurs et Guides.
 */
export const publicAccountDeletionController = async (req: Request, res: Response) => {
    try {
        const clientIp = extractClientIp(req);
        const rl = await checkDistributedRateLimit(`pub_del:${clientIp}`, 10, 15 * 60);
        if (!rl.allowed) {
            return res.status(429).json({
                message: 'Trop de tentatives. Veuillez réessayer dans quelques minutes.',
            });
        }

        const parsed = publicDeletionSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Informations incomplètes.',
            });
        }

        const cleanId = parsed.data.identifier.trim();
        await ensureAccountDeletionSchema();
        const userRes = await pg.query(
            `SELECT id, password, role, is_super_admin, deletion_requested_at, anonymized_at
             FROM users
             WHERE LOWER(username) = LOWER($1)
                OR LOWER(email) = LOWER($1)
                OR (phone IS NOT NULL AND REGEXP_REPLACE(phone, '\\s+', '', 'g') = REGEXP_REPLACE($1, '\\s+', '', 'g'))
             LIMIT 1`,
            [cleanId]
        );
        const row = userRes.rows?.[0];
        if (!row) {
            return res.status(401).json({ message: 'Identifiant ou mot de passe incorrect.' });
        }

        const pwdOk = await verifyUserPlainPassword(row.password, parsed.data.password);
        if (!pwdOk) {
            return res.status(401).json({ message: 'Identifiant ou mot de passe incorrect.' });
        }

        const roleNorm = String(row.role || '').toLowerCase();
        if (row.is_super_admin || !['hunter', 'hunting-guide', 'amodiataire'].includes(roleNorm)) {
            return res.status(403).json({
                message: 'Cette procédure publique concerne uniquement les comptes Chasseur, Guide de chasse et Amodiataire.',
            });
        }

        if (row.anonymized_at) {
            return res.json({
                ok: true,
                mode: 'immediate_anonymized',
                message: 'Ce compte est déjà définitivement supprimé.',
            });
        }

        if (row.deletion_requested_at) {
            return res.json({
                ok: true,
                mode: 'deactivated_pending_campaign_end',
                message:
                    'Votre demande de suppression est déjà enregistrée et votre compte est désactivé en attente de clôture en fin de campagne.',
            });
        }

        const result = await requestAccountDeletion({
            targetUserId: Number(row.id),
            reason: parsed.data.reason || null,
            io: req.app.get('io'),
            userSockets: req.app.get('userSockets'),
        });

        return res.json({
            ok: true,
            mode: result.mode,
            message: result.message,
        });
    } catch (error: any) {
        const status = Number(error?.status) || 500;
        console.error('[AUTH] Erreur publicAccountDeletionController:', error);
        return res.status(status).json({
            message: error?.message || 'Impossible de traiter la demande de suppression.',
        });
    }
};

const requestReactivationSchema = z.object({
    identifier: z.string().min(1, 'Identifiant requis.'),
    password: z.string().min(1, 'Mot de passe requis.'),
});

/**
 * POST /api/auth/request-reactivation
 * Permet à un Chasseur ou Guide dont le compte est désactivé suite à sa demande de suppression
 * de solliciter la réactivation auprès du Super-Administrateur.
 */
export const requestReactivationController = async (req: Request, res: Response) => {
    try {
        const clientIp = extractClientIp(req);
        const rl = await checkDistributedRateLimit(`req_react:${clientIp}`, 10, 15 * 60);
        if (!rl.allowed) {
            return res.status(429).json({
                message: 'Trop de tentatives. Veuillez réessayer dans quelques minutes.',
            });
        }

        const parsed = requestReactivationSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || 'Identifiant et mot de passe requis.',
            });
        }

        const result = await submitAccountReactivationRequest({
            identifier: parsed.data.identifier,
            password: parsed.data.password,
            ip: clientIp,
        });

        return res.json({
            ok: true,
            alreadyRequested: result.alreadyRequested,
            message: result.message,
        });
    } catch (error: any) {
        const status = Number(error?.status) || 500;
        console.error('[AUTH] Erreur requestReactivationController:', error);
        return res.status(status).json({
            message: error?.message || 'Impossible d\'enregistrer la demande de réactivation.',
        });
    }
};
