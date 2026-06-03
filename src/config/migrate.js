const pool = require('./db');

async function runMigration() {
  try {
    console.log('Checking database table structure...');
    
    // Check if rejection_reason exists on organizer
    const organizerCheck = await pool.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name = 'organizer' AND column_name = 'rejection_reason'
    `);
    
    if (organizerCheck.rows.length === 0) {
      console.log('Adding rejection_reason column to organizer table...');
      await pool.query('ALTER TABLE organizer ADD COLUMN rejection_reason text');
      console.log('✅ Successfully added rejection_reason column!');
    } else {
      console.log('ℹ️ rejection_reason column already exists in organizer table.');
    }

    // Check if new columns exist on event table
    const eventCheck = await pool.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name = 'event' AND column_name IN ('bank_details', 'target_faculties', 'target_departments')
    `);
    
    const existingEventCols = eventCheck.rows.map(r => r.column_name);

    if (!existingEventCols.includes('bank_details')) {
      console.log('Adding bank_details column to event table...');
      await pool.query('ALTER TABLE event ADD COLUMN bank_details text');
      console.log('✅ Successfully added bank_details column!');
    }
    
    if (!existingEventCols.includes('target_faculties')) {
      console.log('Adding target_faculties column to event table...');
      await pool.query('ALTER TABLE event ADD COLUMN target_faculties json');
      console.log('✅ Successfully added target_faculties column!');
    }

    if (!existingEventCols.includes('target_departments')) {
      console.log('Adding target_departments column to event table...');
      await pool.query('ALTER TABLE event ADD COLUMN target_departments json');
      console.log('✅ Successfully added target_departments column!');
    }

  } catch (error) {
    console.error('❌ Migration failed:', error);
  } finally {
    await pool.end();
  }
}

runMigration();
