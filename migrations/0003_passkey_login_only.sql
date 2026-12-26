-- A passkey registered for sign-in only has no KMS key, so kmsEndpoint and
-- kmsKeyId become nullable. SQLite cannot drop NOT NULL from a column, so the
-- table is rebuilt. No table references airAccountPasskey, so this is safe with
-- foreign keys enforced, as D1 does. Back up the database first.

create table "airAccountPasskey_new" ("id" text not null primary key, "userId" text not null references "user" ("id") on delete cascade, "credentialId" text not null unique, "publicKey" text not null, "counter" integer not null, "transports" text, "userHandle" text not null, "kmsEndpoint" text, "kmsKeyId" text, "address" text, "chainId" integer, "createdAt" date not null);

insert into "airAccountPasskey_new" ("id", "userId", "credentialId", "publicKey", "counter", "transports", "userHandle", "kmsEndpoint", "kmsKeyId", "address", "chainId", "createdAt")
  select "id", "userId", "credentialId", "publicKey", "counter", "transports", "userHandle", "kmsEndpoint", "kmsKeyId", "address", "chainId", "createdAt" from "airAccountPasskey";

drop table "airAccountPasskey";

alter table "airAccountPasskey_new" rename to "airAccountPasskey";

create index "airAccountPasskey_userId_idx" on "airAccountPasskey" ("userId");
