import bcrypt from 'bcryptjs';
import * as dotenv from 'dotenv';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import * as schema from '../shared/schema.js';

dotenv.config();

function assertNoPasswordInCliArgs(argv: readonly string[]): void {
  const forbidden = argv.some((arg) => /password|pwd|pass=/i.test(arg));
  if (forbidden || argv.length > 2) {
    console.error('❌ Sécurité : aucun mot de passe ni argument positionnel n’est accepté en ligne de commande.');
    process.exit(1);
  }
}

function promptText(rl: readline.Interface, label: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(label, (answer) => resolve(answer.trim()));
  });
}

function promptHiddenPassword(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Terminal interactif (TTY) requis pour saisir le mot de passe sans écho.'));
      return;
    }

    let muted = false;
    const mutableStdout = new Writable({
      write(chunk, encoding, callback) {
        if (!muted) process.stdout.write(chunk, encoding);
        callback();
      },
    });

    const rl = readline.createInterface({
      input: process.stdin,
      output: mutableStdout,
      terminal: true,
    });

    process.stdout.write(label);
    muted = true;
    rl.question('', (answer) => {
      muted = false;
      process.stdout.write('\n');
      rl.close();
      resolve(answer);
    });
  });
}

async function main(): Promise<void> {
  assertNoPasswordInCliArgs(process.argv);

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL est obligatoire pour exécuter bootstrap-superadmin.');
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let username = '';
  let email = '';
  let firstName = '';
  let lastName = '';
  try {
    username = await promptText(rl, 'Identifiant SuperAdmin (username) : ');
    email = await promptText(rl, 'Adresse email SuperAdmin : ');
    firstName = await promptText(rl, 'Prénom : ');
    lastName = await promptText(rl, 'Nom : ');
  } finally {
    rl.close();
  }

  if (!username || !email) {
    console.error('❌ Identifiant et adresse email obligatoires.');
    process.exit(1);
  }

  const password = await promptHiddenPassword('Mot de passe (>= 12 caractères, saisie masquée) : ');
  const confirm = await promptHiddenPassword('Confirmer le mot de passe : ');

  if (password !== confirm) {
    console.error('❌ Les deux mots de passe ne correspondent pas.');
    process.exit(1);
  }
  if (password.length < 12) {
    console.error('❌ Le mot de passe doit contenir au moins 12 caractères.');
    process.exit(1);
  }

  // Même mécanisme de hachage que server/controllers/auth.controller.ts & server/storage.ts
  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(password, salt);

  const queryClient = postgres(databaseUrl, { max: 1 });
  const db = drizzle(queryClient, { schema });

  try {
    const created = await db.transaction(async (tx) => {
      // Sérialiser toute initialisation concurrente sans bloquer les lectures SELECT
      await tx.execute(sql`LOCK TABLE public.super_admins IN EXCLUSIVE MODE`);

      const existingSaRows = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.superAdmins);
      const existingFlagRows = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.users)
        .where(eq(schema.users.isSuperAdmin, true));

      if ((existingSaRows[0]?.count ?? 0) > 0 || (existingFlagRows[0]?.count ?? 0) > 0) {
        throw new Error('INITIALIZATION_REFUSED: un SuperAdministrateur initial existe déjà.');
      }

      const [user] = await tx
        .insert(schema.users)
        .values({
          username,
          email,
          password: hashedPassword,
          firstName: firstName || null,
          lastName: lastName || null,
          role: 'admin',
          isSuperAdmin: true,
          isActive: true,
          active: true,
          isSuspended: false,
        })
        .returning({
          id: schema.users.id,
          username: schema.users.username,
          isSuperAdmin: schema.users.isSuperAdmin,
          role: schema.users.role,
          isActive: schema.users.isActive,
        });

      await tx.insert(schema.superAdmins).values({ userId: user.id });

      const [saVerify] = await tx
        .select({ userId: schema.superAdmins.userId })
        .from(schema.superAdmins)
        .where(eq(schema.superAdmins.userId, user.id))
        .limit(1);

      if (!user.isSuperAdmin || !saVerify) {
        throw new Error('VERIFICATION_FAILED: permissions SuperAdmin non vérifiées en base.');
      }

      return user;
    });

    console.log(
      `✅ Premier SuperAdministrateur créé et vérifié (id=${created.id}, username=${created.username}, role=${created.role}, isSuperAdmin=${created.isSuperAdmin}).`
    );
  } catch (err: any) {
    console.error('❌ Échec bootstrap-superadmin:', err?.message || err);
    process.exitCode = 1;
  } finally {
    await queryClient.end();
  }
}

void main();
