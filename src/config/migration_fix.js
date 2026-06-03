const pool = require('./db');

async function runMigration() {
  try {
    console.log('Fixing Event table constraints...');
    await pool.query('ALTER TABLE event ALTER COLUMN capacity DROP NOT NULL');
    await pool.query('ALTER TABLE event ALTER COLUMN event_date DROP NOT NULL');
    await pool.query('ALTER TABLE event ALTER COLUMN start_time DROP NOT NULL');
    await pool.query('ALTER TABLE event ALTER COLUMN end_time DROP NOT NULL');
    await pool.query('ALTER TABLE event ALTER COLUMN registration_deadline DROP NOT NULL');
    console.log('✅ Successfully dropped NOT NULL constraints for draft compatibility!');
  } catch (error) {
    console.error('❌ Migration failed:', error);
  } finally {
    await pool.end();
  }
}

runMigration();
