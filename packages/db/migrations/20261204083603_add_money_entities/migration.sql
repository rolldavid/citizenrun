CREATE TABLE "donor_entities" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "donor_entities_source_key_key" UNIQUE,
	"entity_type" text NOT NULL,
	"scope" text NOT NULL,
	"fec_committee_id" text CONSTRAINT "donor_entities_fec_committee_id_key" UNIQUE,
	"name_as_filed" text NOT NULL,
	"display_name" text,
	"display_name_on" date,
	"fec_committee_type" text,
	"fec_designation" text,
	"fec_org_type" text,
	"connected_org_name" text,
	"connected_org_source" text,
	"connected_org_relationship" text,
	"is_lobbyist_registrant" boolean,
	"is_conduit" boolean,
	"conduit_basis" text[],
	"is_platform" boolean,
	"platform_basis" text,
	"is_major" boolean,
	"major_channel" text,
	"major_cycle" integer,
	"major_amount_cents" bigint,
	"group_id" uuid,
	"lda_registrant_ids" text[],
	"lda_registrant_name" text,
	"lda_issue_codes" text[],
	"reviewed_on" date,
	"field_meta" jsonb DEFAULT '{}' NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "donor_entities_entity_type_check" CHECK (entity_type in ('fec_committee', 'organisation', 'state_donor')),
	CONSTRAINT "donor_entities_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "donor_entities_key_form_check" CHECK ((entity_type = 'fec_committee' and scope = 'federal' and fec_committee_id is not null
        and source_key = 'fec:' || fec_committee_id)
    or (entity_type = 'organisation' and scope = 'federal' and fec_committee_id is null
        and source_key ~ '^org:[a-z0-9]+(-[a-z0-9]+)*$')
    or (entity_type = 'state_donor' and scope <> 'federal' and fec_committee_id is null
        and source_key ~ ('^state:' || scope || ':[a-z0-9]+(-[a-z0-9]+)*$'))),
	CONSTRAINT "donor_entities_fec_committee_id_check" CHECK (fec_committee_id ~ '^C[0-9]{8}$'),
	CONSTRAINT "donor_entities_fec_fields_check" CHECK ((entity_type = 'fec_committee'
      and fec_committee_type is not null and fec_designation is not null
      and is_lobbyist_registrant is not null and is_lobbyist_registrant = (fec_designation = 'B')
      and is_conduit is not null and is_platform is not null and is_major is not null)
    or (entity_type <> 'fec_committee'
      and fec_committee_type is null and fec_designation is null and fec_org_type is null
      and is_lobbyist_registrant is null and is_conduit is null and is_platform is null and is_major is null)),
	CONSTRAINT "donor_entities_fec_committee_type_check" CHECK (fec_committee_type in ('C', 'D', 'E', 'H', 'I', 'N', 'O', 'P', 'Q', 'S', 'U', 'V', 'W', 'X', 'Y', 'Z')),
	CONSTRAINT "donor_entities_fec_designation_check" CHECK (fec_designation in ('A', 'B', 'D', 'J', 'P', 'U')),
	CONSTRAINT "donor_entities_fec_org_type_check" CHECK (fec_org_type in ('C', 'L', 'M', 'T', 'V', 'W')),
	CONSTRAINT "donor_entities_connected_org_check" CHECK ((connected_org_name is null) = (connected_org_source is null)),
	CONSTRAINT "donor_entities_connected_org_source_check" CHECK (connected_org_source in ('bulk_cm', 'form1', 'api')),
	CONSTRAINT "donor_entities_connected_org_relationship_check" CHECK (connected_org_relationship in (
    'connected_organization', 'affiliated_committee', 'joint_fundraising_representative', 'leadership_pac_sponsor')),
	CONSTRAINT "donor_entities_conduit_check" CHECK ((is_conduit is true) = (conduit_basis is not null)
    and (conduit_basis is null or (cardinality(conduit_basis) > 0
      and conduit_basis <@ array['recipient_15e', 'conduit_24t_24i', 'bulk_earmark_text', 'line23_gap']::text[]))),
	CONSTRAINT "donor_entities_platform_check" CHECK ((is_platform is true) = (platform_basis is not null)
    and (platform_basis is null or platform_basis in ('recipient_count', 'own_words'))),
	CONSTRAINT "donor_entities_platform_not_conduit_lobby_check" CHECK (is_platform is not true or is_major is false),
	CONSTRAINT "donor_entities_major_check" CHECK ((is_major is true and major_channel is not null and major_channel in ('direct', 'independent', 'earmarked')
      and major_cycle is not null and major_amount_cents is not null)
    or (is_major is not true and major_channel is null and major_cycle is null and major_amount_cents is null)),
	CONSTRAINT "donor_entities_major_kind_check" CHECK (is_major is not true or (fec_committee_type not in ('H', 'S', 'P', 'X', 'Y', 'Z')
      and fec_designation not in ('P', 'A', 'D'))),
	CONSTRAINT "donor_entities_major_cycle_check" CHECK (major_cycle between 1976 and 2100 and major_cycle % 2 = 0),
	CONSTRAINT "donor_entities_display_name_check" CHECK ((display_name is null) = (display_name_on is null)),
	CONSTRAINT "donor_entities_lda_check" CHECK ((lda_registrant_ids is null and lda_registrant_name is null and lda_issue_codes is null)
    or (lda_registrant_ids is not null and lda_registrant_name is not null))
);
--> statement-breakpoint
CREATE TABLE "donor_entity_names" (
	"entity_id" uuid,
	"spelling" text,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "donor_entity_names_pkey" PRIMARY KEY("entity_id","spelling"),
	CONSTRAINT "donor_entity_names_source_check" CHECK (source in ('fec_master', 'fec_form3l', 'state_filed'))
);
--> statement-breakpoint
CREATE TABLE "entity_groups" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "entity_groups_source_key_key" UNIQUE,
	"name" text NOT NULL,
	"reviewed_on" date NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_groups_source_key_check" CHECK (source_key ~ '^group:[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "entity_links" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "entity_links_source_key_key" UNIQUE,
	"link_type" text NOT NULL,
	"from_entity_id" uuid NOT NULL,
	"to_entity_id" uuid,
	"to_committee_id" text,
	"to_name" text,
	"cycle" integer,
	"amount_cents" bigint,
	"share_bp" integer,
	"quote" text,
	"quote_url" text,
	"quote_read_on" date,
	"saved_copy_sha256" text,
	"source_url" text NOT NULL,
	"reviewed_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_links_link_type_check" CHECK (link_type in (
    'affiliated_transfer', 'connected_org', 'own_words', 'funded_by', 'transfer_to')),
	CONSTRAINT "entity_links_to_check" CHECK ((to_entity_id is not null and to_committee_id is null and to_name is null)
    or (link_type = 'transfer_to' and to_entity_id is null and to_committee_id is not null and to_name is not null)),
	CONSTRAINT "entity_links_not_self_check" CHECK (to_entity_id is distinct from from_entity_id),
	CONSTRAINT "entity_links_to_committee_id_check" CHECK (to_committee_id ~ '^C[0-9]{8}$'),
	CONSTRAINT "entity_links_cycle_check" CHECK (cycle between 1976 and 2100 and cycle % 2 = 0),
	CONSTRAINT "entity_links_share_bp_check" CHECK (share_bp between 0 and 10000),
	CONSTRAINT "entity_links_amount_cents_check" CHECK (amount_cents > 0),
	CONSTRAINT "entity_links_shape_check" CHECK ((link_type = 'own_words' and quote is not null and quote_url is not null and quote_read_on is not null
      and saved_copy_sha256 is not null and amount_cents is null and share_bp is null)
    or (link_type = 'funded_by' and cycle is not null and amount_cents is not null and share_bp is not null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)
    or (link_type = 'transfer_to' and cycle is not null and amount_cents is not null and share_bp is null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)
    or (link_type = 'affiliated_transfer' and cycle is not null and share_bp is null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)
    or (link_type = 'connected_org' and cycle is null and amount_cents is null and share_bp is null
      and quote is null and quote_url is null and quote_read_on is null and saved_copy_sha256 is null)),
	CONSTRAINT "entity_links_saved_copy_sha256_check" CHECK (saved_copy_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "entity_links_quote_url_check" CHECK (quote_url like 'https://%'),
	CONSTRAINT "entity_links_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "donor_entities_group" ON "donor_entities" ("group_id") WHERE group_id is not null;--> statement-breakpoint
CREATE INDEX "donor_entities_major" ON "donor_entities" ("fec_committee_id") WHERE is_major and retired_at is null;--> statement-breakpoint
CREATE INDEX "donor_entities_platform" ON "donor_entities" ("id") WHERE is_platform;--> statement-breakpoint
CREATE INDEX "donor_entities_scope" ON "donor_entities" ("scope","entity_type") WHERE retired_at is null;--> statement-breakpoint
CREATE INDEX "donor_entity_names_spelling" ON "donor_entity_names" (upper(spelling));--> statement-breakpoint
CREATE INDEX "entity_links_from" ON "entity_links" ("from_entity_id","link_type");--> statement-breakpoint
CREATE INDEX "entity_links_to" ON "entity_links" ("to_entity_id") WHERE to_entity_id is not null;--> statement-breakpoint
ALTER TABLE "donor_entities" ADD CONSTRAINT "donor_entities_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "entity_groups"("id");--> statement-breakpoint
ALTER TABLE "donor_entity_names" ADD CONSTRAINT "donor_entity_names_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "entity_links" ADD CONSTRAINT "entity_links_from_entity_id_fkey" FOREIGN KEY ("from_entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "entity_links" ADD CONSTRAINT "entity_links_to_entity_id_fkey" FOREIGN KEY ("to_entity_id") REFERENCES "donor_entities"("id");