const pool = require('./src/config/db');

async function check() {
  try {
    const cols = await pool.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'approval'
    `);
    console.log('Approval COLUMNS:', cols.rows.map(r => `${r.column_name} (${r.data_type})`));
  } catch (err) {
    console.error(err);
  } finally {
    pool.end();
  }
}

check();
