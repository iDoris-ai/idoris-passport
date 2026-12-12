-- airAccountPasskey table of the @aastar/better-auth-airaccount plugin, in the
-- exact shape scripts/generate-migrations.ts (better-auth 1.7.29 getMigrations)
-- produces when AIRACCOUNT=on. The table is only read and written while the
-- AIRACCOUNT switch is on; with the switch off no code touches it.

create table "airAccountPasskey" ("id" text not null primary key, "userId" text not null references "user" ("id") on delete cascade, "credentialId" text not null unique, "publicKey" text not null, "counter" integer not null, "transports" text, "userHandle" text not null, "kmsEndpoint" text not null, "kmsKeyId" text not null, "address" text, "chainId" integer, "createdAt" date not null);

create index "airAccountPasskey_userId_idx" on "airAccountPasskey" ("userId");
