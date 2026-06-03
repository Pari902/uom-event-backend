const pool = require('./config/db');

async function main() {
  try {
    const columns = await pool.query(`
      SELECT column_name, data_type, character_maximum_length
      FROM information_schema.columns
      WHERE table_name = 'organizer'
    `);
    console.log('ORGANIZER COLUMNS:');
    console.log(JSON.stringify(columns.rows));
  } catch (err) {
    console.error('Error querying DB:', err);
  } finally {
    await pool.end();
  }
}

main();
