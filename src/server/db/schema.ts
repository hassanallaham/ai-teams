import { db } from './connection';

/**
 * Creates all Version 1 tables, relational constraints, indexes, and SQLite triggers
 * in an idempotent manner on server boot.
 */
export async function initializeSchema(): Promise<void> {
  // 1. providers
  if (!(await db.schema.hasTable('providers'))) {
    await db.schema.createTable('providers', (t) => {
      t.increments('id').primary();
      t.string('provider_id').notNullable().unique();
      t.string('display_name').notNullable().unique();
      t.string('base_url').notNullable(); // Intentionally non-unique for multi-account / mock endpoints
      t.text('api_key').nullable().defaultTo(null);
      t.string('compatible_with').notNullable().defaultTo('openai');
      t.boolean('is_local').notNullable().defaultTo(false);
      t.boolean('is_mock').notNullable().defaultTo(false);
      t.text('description').nullable().defaultTo(null);
      t.timestamps(true, true);
    });
    await db.raw(
      `CREATE TRIGGER IF NOT EXISTS trg_providers_check BEFORE INSERT ON providers
       BEGIN
         SELECT CASE WHEN NEW.compatible_with NOT IN ('openai','anthropic','google','none')
           THEN RAISE(ABORT, 'Invalid compatible_with value') END;
       END;`
    );
  }

  // 2. llms (Unified normal | embedder | reranker registry)
  if (!(await db.schema.hasTable('llms'))) {
    await db.schema.createTable('llms', (t) => {
      t.increments('id').primary();
      t.integer('provider')
        .notNullable()
        .index()
        .references('id')
        .inTable('providers')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.string('llm_id').notNullable();
      t.string('display_name').notNullable().unique();
      t.string('type').notNullable().defaultTo('normal').index();
      t.integer('dimensions').nullable().defaultTo(null);
      t.integer('context_size').notNullable().defaultTo(128000);
      t.boolean('is_reasoner').notNullable().defaultTo(true);
      t.boolean('has_vision_capability').notNullable().defaultTo(false);
      t.boolean('trained_tool_calling').notNullable().defaultTo(true);
      t.float('input_cost_per_1m').notNullable().defaultTo(0);
      t.float('output_cost_per_1m').notNullable().defaultTo(0);
      t.text('description').nullable().defaultTo(null);
    });

    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_llms_validate_insert BEFORE INSERT ON llms
      BEGIN
        SELECT CASE WHEN NEW.type NOT IN ('normal','embedder','reranker')
          THEN RAISE(ABORT, 'Invalid llm type') END;
        SELECT CASE WHEN NEW.type = 'embedder' AND (NEW.dimensions IS NULL OR NEW.dimensions <= 0)
          THEN RAISE(ABORT, 'Embedder LLM requires positive dimensions') END;
        SELECT CASE WHEN NEW.type <> 'embedder' AND NEW.dimensions IS NOT NULL
          THEN RAISE(ABORT, 'Non-embedder LLM must have NULL dimensions') END;
      END;
    `);
    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_llms_validate_update BEFORE UPDATE ON llms
      BEGIN
        SELECT CASE WHEN NEW.type NOT IN ('normal','embedder','reranker')
          THEN RAISE(ABORT, 'Invalid llm type') END;
        SELECT CASE WHEN NEW.type = 'embedder' AND (NEW.dimensions IS NULL OR NEW.dimensions <= 0)
          THEN RAISE(ABORT, 'Embedder LLM requires positive dimensions') END;
        SELECT CASE WHEN NEW.type <> 'embedder' AND NEW.dimensions IS NOT NULL
          THEN RAISE(ABORT, 'Non-embedder LLM must have NULL dimensions') END;
      END;
    `);
  }

  // 3. tools (Synced from /tools directory via chokidar)
  if (!(await db.schema.hasTable('tools'))) {
    await db.schema.createTable('tools', (t) => {
      t.increments('id').primary();
      t.string('name').notNullable().unique();
      t.text('description').notNullable();
      t.string('source').notNullable().defaultTo('custom_file');
      t.text('file_path').nullable().defaultTo(null);
      t.boolean('require_approval').notNullable().defaultTo(false);
      t.text('inputs_schema_json').nullable().defaultTo(null);
      t.boolean('is_active').notNullable().defaultTo(true).index();
      t.timestamp('updated_at').defaultTo(db.fn.now());
    });
  }

  // 4. mcps (Remote-only MCP servers)
  if (!(await db.schema.hasTable('mcps'))) {
    await db.schema.createTable('mcps', (t) => {
      t.increments('id').primary();
      t.string('name').notNullable().unique();
      t.string('display_name').notNullable().unique();
      t.string('transport').notNullable().defaultTo('streamable_http');
      t.text('endpoint_url').notNullable();
      t.string('auth_type').notNullable().defaultTo('none');
      t.text('auth_config_json').nullable().defaultTo(null);
      t.text('cached_tools_json').nullable().defaultTo('[]');
      t.boolean('is_enabled').notNullable().defaultTo(true);
      t.timestamp('last_synced_at').nullable().defaultTo(null);
      t.text('description').nullable().defaultTo(null);
    });
  }

  // 5. skills (Manual or downloaded from internet URL)
  if (!(await db.schema.hasTable('skills'))) {
    await db.schema.createTable('skills', (t) => {
      t.increments('id').primary();
      t.string('name').notNullable().unique();
      t.text('description').nullable().defaultTo(null);
      t.string('source_type').notNullable().defaultTo('manual');
      t.text('source_url').nullable().defaultTo(null);
      t.text('content').notNullable();
      t.string('version').notNullable().defaultTo('1.0.0');
      t.boolean('is_enabled').notNullable().defaultTo(true);
      t.timestamp('last_fetched_at').nullable().defaultTo(null);
      t.timestamps(true, true);
    });
  }

  // 6. agents
  if (!(await db.schema.hasTable('agents'))) {
    await db.schema.createTable('agents', (t) => {
      t.increments('id').primary();
      t.string('name').notNullable().unique();
      t.text('description').nullable().defaultTo(null);
      t.integer('llm')
        .notNullable()
        .index()
        .references('id')
        .inTable('llms')
        .onUpdate('CASCADE')
        .onDelete('RESTRICT');
      t.text('directions').nullable().defaultTo(null);
      t.text('output_schema').nullable().defaultTo(null);
      t.string('output_type').notNullable().defaultTo('text');
      t.text('output_directions').nullable().defaultTo(null);
      t.integer('max_output').nullable().defaultTo(null);
      t.float('temperature').notNullable().defaultTo(0.6);
      t.boolean('is_system').notNullable().defaultTo(false);
      t.text('note').nullable().defaultTo(null);
      t.timestamps(true, true);
    });
  }

  // 7. agents_tools
  if (!(await db.schema.hasTable('agents_tools'))) {
    await db.schema.createTable('agents_tools', (t) => {
      t.integer('agent')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('tool')
        .notNullable()
        .index()
        .references('id')
        .inTable('tools')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.primary(['agent', 'tool']);
    });
  }

  // 8. agents_mcps
  if (!(await db.schema.hasTable('agents_mcps'))) {
    await db.schema.createTable('agents_mcps', (t) => {
      t.integer('agent')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('mcp')
        .notNullable()
        .index()
        .references('id')
        .inTable('mcps')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.boolean('require_approval_override').nullable().defaultTo(null);
      t.primary(['agent', 'mcp']);
    });
  }

  // 9. agents_skills
  if (!(await db.schema.hasTable('agents_skills'))) {
    await db.schema.createTable('agents_skills', (t) => {
      t.integer('agent')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('skill')
        .notNullable()
        .index()
        .references('id')
        .inTable('skills')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.primary(['agent', 'skill']);
    });
  }

  // 10. agents_contacts
  if (!(await db.schema.hasTable('agents_contacts'))) {
    await db.schema.createTable('agents_contacts', (t) => {
      t.integer('agent')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('contact')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.string('ask_or_delegate').notNullable();
      t.primary(['agent', 'contact', 'ask_or_delegate']);
    });
    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_agents_contacts_check BEFORE INSERT ON agents_contacts
      BEGIN
        SELECT CASE WHEN NEW.agent = NEW.contact
          THEN RAISE(ABORT, 'Agent cannot be its own contact') END;
        SELECT CASE WHEN NEW.ask_or_delegate NOT IN ('ask','delegate')
          THEN RAISE(ABORT, 'Invalid ask_or_delegate value') END;
      END;
    `);
  }

  // 11. teams
  if (!(await db.schema.hasTable('teams'))) {
    await db.schema.createTable('teams', (t) => {
      t.increments('id').primary();
      t.string('name').notNullable().unique();
      t.text('description').nullable().defaultTo(null);
      t.string('type').notNullable();
      t.integer('leader_agent')
        .nullable()
        .defaultTo(null)
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('RESTRICT');
      t.integer('max_turns').notNullable().defaultTo(20);
      t.integer('max_handoffs').notNullable().defaultTo(12);
      t.timestamps(true, true);
    });
    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_teams_validate_insert BEFORE INSERT ON teams
      BEGIN
        SELECT CASE WHEN NEW.type NOT IN ('Sequential','Hierarchical','Autonomous')
          THEN RAISE(ABORT, 'Invalid team type') END;
        SELECT CASE WHEN NEW.type = 'Hierarchical' AND NEW.leader_agent IS NULL
          THEN RAISE(ABORT, 'Hierarchical team requires a leader_agent') END;
        SELECT CASE WHEN NEW.type <> 'Hierarchical' AND NEW.leader_agent IS NOT NULL
          THEN RAISE(ABORT, 'Non-Hierarchical team cannot have a leader_agent') END;
      END;
    `);
    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_teams_validate_update BEFORE UPDATE ON teams
      BEGIN
        SELECT CASE WHEN NEW.type NOT IN ('Sequential','Hierarchical','Autonomous')
          THEN RAISE(ABORT, 'Invalid team type') END;
        SELECT CASE WHEN NEW.type = 'Hierarchical' AND NEW.leader_agent IS NULL
          THEN RAISE(ABORT, 'Hierarchical team requires a leader_agent') END;
        SELECT CASE WHEN NEW.type <> 'Hierarchical' AND NEW.leader_agent IS NOT NULL
          THEN RAISE(ABORT, 'Non-Hierarchical team cannot have a leader_agent') END;
      END;
    `);
  }

  // 12. teams_agents (Fixed FK -> teams(id) + order_index + leader exclusion trigger)
  if (!(await db.schema.hasTable('teams_agents'))) {
    await db.schema.createTable('teams_agents', (t) => {
      t.integer('team')
        .notNullable()
        .index()
        .references('id')
        .inTable('teams')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('agent')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('order_index').notNullable().defaultTo(0);
      t.primary(['team', 'agent']);
    });
    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_teams_agents_no_leader_insert BEFORE INSERT ON teams_agents
      BEGIN
        SELECT CASE WHEN NEW.agent = (SELECT leader_agent FROM teams WHERE id = NEW.team)
          THEN RAISE(ABORT, 'Leader agent cannot also be a team worker agent') END;
      END;
    `);
    await db.raw(`
      CREATE TRIGGER IF NOT EXISTS trg_teams_agents_no_leader_update BEFORE UPDATE ON teams_agents
      BEGIN
        SELECT CASE WHEN NEW.agent = (SELECT leader_agent FROM teams WHERE id = NEW.team)
          THEN RAISE(ABORT, 'Leader agent cannot also be a team worker agent') END;
      END;
    `);
  }

  // 13. memories (With deleted_at soft-delete column)
  if (!(await db.schema.hasTable('memories'))) {
    await db.schema.createTable('memories', (t) => {
      t.increments('id').primary();
      t.integer('agent')
        .notNullable()
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.string('category').nullable().defaultTo(null).index();
      t.text('tags').notNullable().defaultTo('[]');
      t.text('memo').notNullable();
      t.timestamps(true, true);
      t.timestamp('deleted_at').nullable().defaultTo(null).index();
    });
  }

  // 14. sessions (Fixed FK -> teams(id))
  if (!(await db.schema.hasTable('sessions'))) {
    await db.schema.createTable('sessions', (t) => {
      t.increments('id').primary();
      t.string('title').notNullable().unique();
      t.integer('team')
        .notNullable()
        .index()
        .references('id')
        .inTable('teams')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.string('status').notNullable().defaultTo('idle');
      t.integer('compaction_threshold_pct').notNullable().defaultTo(80);
      t.timestamps(true, true);
    });
  }

  // 15. messages
  if (!(await db.schema.hasTable('messages'))) {
    await db.schema.createTable('messages', (t) => {
      t.increments('id').primary();
      t.integer('session')
        .notNullable()
        .index()
        .references('id')
        .inTable('sessions')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.string('role').notNullable();
      t.integer('agent')
        .nullable()
        .defaultTo(null)
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('to_agent')
        .nullable()
        .defaultTo(null)
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('tool')
        .nullable()
        .defaultTo(null)
        .index()
        .references('id')
        .inTable('tools')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.string('tool_call_id').nullable().defaultTo(null);
      t.text('tool_args_json').nullable().defaultTo(null);
      t.string('visibility').notNullable().defaultTo('user_facing');
      t.string('status').notNullable().defaultTo('completed');
      t.text('content').notNullable().defaultTo('');
      t.integer('prompt_tokens').notNullable().defaultTo(0);
      t.integer('completion_tokens').notNullable().defaultTo(0);
      t.integer('token_count').notNullable().defaultTo(0);
      t.float('estimated_cost_usd').notNullable().defaultTo(0);
      t.integer('latency_ms').notNullable().defaultTo(0);
      t.timestamp('created_at').defaultTo(db.fn.now());
    });
  }

  // 16. compactions (Includes id PK and up_to_message_id watermark)
  if (!(await db.schema.hasTable('compactions'))) {
    await db.schema.createTable('compactions', (t) => {
      t.increments('id').primary();
      t.integer('session')
        .notNullable()
        .index()
        .references('id')
        .inTable('sessions')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('agent')
        .nullable()
        .defaultTo(null)
        .index()
        .references('id')
        .inTable('agents')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.integer('up_to_message_id')
        .notNullable()
        .references('id')
        .inTable('messages')
        .onUpdate('CASCADE')
        .onDelete('CASCADE');
      t.text('history').notNullable();
      t.integer('tokens_before').notNullable().defaultTo(0);
      t.integer('tokens_after').notNullable().defaultTo(0);
      t.timestamp('created_at').defaultTo(db.fn.now());
    });
  }

  // 17. settings
  if (!(await db.schema.hasTable('settings'))) {
    await db.schema.createTable('settings', (t) => {
      t.string('key').primary();
      t.text('value_json').notNullable();
      t.timestamp('updated_at').defaultTo(db.fn.now());
    });
  }
}
