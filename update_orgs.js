const pool = require('./src/config/db');

async function update() {
  try {
    await pool.query("ALTER TABLE organizer DROP CONSTRAINT IF EXISTS organizer_organization_type_check");
    console.log('Dropped check constraint');
    const res = await pool.query("UPDATE organizer SET organization_type = 'Faculty - Faculty of Engineering' WHERE organization_type = 'Faculty'");
    console.log(res.rowCount + ' rows updated');
    const res2 = await pool.query("UPDATE organizer SET organization_type = 'Club - Rotaract Club of University of Moratuwa' WHERE organization_type = 'Student Club'");
    console.log(res2.rowCount + ' rows updated');
  } catch (e) {
    console.error(e);
  } finally {
    pool.end();
  }
}

update();
