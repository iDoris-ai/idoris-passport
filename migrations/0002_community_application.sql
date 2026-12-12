create table "communityApplication" (
  "id" text not null primary key,
  "userId" text not null references "user" ("id") on delete cascade,
  "contactEmail" text not null,
  "communityName" text not null,
  "description" text not null,
  "websiteUrl" text not null,
  "websiteHost" text not null,
  "redirectUris" text not null,
  "logoUrl" text,
  "listPublicly" integer not null check ("listPublicly" in (0, 1)),
  "status" text not null check ("status" in ('pending', 'provisioning', 'approved', 'rejected', 'withdrawn')),
  "reviewNote" text,
  "reviewedBy" text,
  "reviewedAt" date,
  "clientId" text unique,
  "provisioningAt" date,
  "createdAt" date not null,
  "updatedAt" date not null
);

create index "communityApplication_user_created" on "communityApplication" ("userId", "createdAt" desc, "id");
create index "communityApplication_user_status" on "communityApplication" ("userId", "status");
create unique index "communityApplication_open_host" on "communityApplication" ("websiteHost")
  where "status" in ('pending', 'provisioning');
create index "communityApplication_status_created" on "communityApplication" ("status", "createdAt")
  where "status" = 'pending' or "status" = 'provisioning';
create index "communityApplication_public" on "communityApplication" ("reviewedAt" desc)
  where "status" = 'approved' and "listPublicly" = 1;
create index "communityApplication_queue" on "communityApplication" ("createdAt", "id")
  where "status" in ('pending', 'provisioning');
create index "communityApplication_history" on "communityApplication" ("createdAt" desc, "id")
  where "status" not in ('pending', 'provisioning');
