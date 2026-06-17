const pool = require('../config/db');

// @desc    Get all events with filters
// @route   GET /api/events
// @access  Public
const getAllEvents = async (req, res) => {
  try {
    const { category, eventType, department, faculty, status, search } = req.query;

    let query = `
      SELECT 
        e.*,
        v.venue_name,
        d.department_name,
        f.faculty_name,
        u.first_name || ' ' || u.last_name as organizer_name,
        (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id AND r.registration_status = 'Confirmed') as registered_count
      FROM Event e
      JOIN Organizer o ON e.organizer_id = o.organizer_id
      JOIN "User" u ON o.user_id = u.user_id
      LEFT JOIN Venue v ON e.venue_id = v.venue_id
      LEFT JOIN Department d ON e.target_department_id = d.department_id
      LEFT JOIN Faculty f ON e.target_faculty_id = f.faculty_id
      WHERE e.status = 'Approved'
    `;

    const params = [];
    let paramIndex = 1;

    if (category) {
      query += ` AND e.event_category = $${paramIndex}`;
      params.push(category);
      paramIndex++;
    }

    if (eventType) {
      query += ` AND e.event_type = $${paramIndex}`;
      params.push(eventType);
      paramIndex++;
    }

    if (search) {
      query += ` AND (e.event_name ILIKE $${paramIndex} OR e.description ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }

    query += ` ORDER BY e.event_date ASC`;

    const result = await pool.query(query, params);

    const events = result.rows.map(event => ({
      ...event,
      isFull: parseInt(event.registered_count) >= event.capacity
    }));

    res.json({
      success: true,
      count: events.length,
      data: events
    });
  } catch (error) {
    console.error('Get all events error:', error);
    res.status(500).json({ success: false, message: 'Error fetching events' });
  }
};

// @desc    Get single event by ID
// @route   GET /api/events/:id
// @access  Public
const getEventById = async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      `SELECT 
        e.*,
        v.venue_name,
        v.location as venue_location,
        v.capacity as venue_capacity,
        d.department_name,
        f.faculty_name,
        u.first_name || ' ' || u.last_name as organizer_name,
        (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id AND r.registration_status = 'Confirmed') as registered_count
      FROM Event e
      JOIN Organizer o ON e.organizer_id = o.organizer_id
      JOIN "User" u ON o.user_id = u.user_id
      LEFT JOIN Venue v ON e.venue_id = v.venue_id
      LEFT JOIN Department d ON e.target_department_id = d.department_id
      LEFT JOIN Faculty f ON e.target_faculty_id = f.faculty_id
      WHERE e.event_id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    const event = result.rows[0];
    event.isFull = parseInt(event.registered_count) >= event.capacity;

    res.json({ success: true, data: event });
  } catch (error) {
    console.error('Get event error:', error);
    res.status(500).json({ success: false, message: 'Error fetching event' });
  }
};

// @desc    Create new event
// @route   POST /api/events
// @access  Private (Organizer only)
const createEvent = async (req, res) => {
  try {
    const {
      eventName, description, eventCategory, eventType, ticketPrice,
      capacity, targetAudience, targetDepartmentId, targetFacultyId,
      eventDate, startTime, endTime, registrationDeadline, venueId,
      bankDetails, targetFaculties, targetDepartments, isDraft
    } = req.body;

    // Get organizer_id
    const organizerResult = await pool.query(
      'SELECT organizer_id, organization_type FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an approved organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;
    const organizationType = organizerResult.rows[0].organization_type;

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      const status = isDraft ? 'Draft' : 'Pending Approval';

      // Insert event
      const eventResult = await pool.query(
        `INSERT INTO Event (
          organizer_id, venue_id, event_name, description, event_category,
          event_type, ticket_price, capacity, target_audience,
          target_department_id, target_faculty_id, event_date,
          start_time, end_time, registration_deadline, status,
          bank_details, target_faculties, target_departments
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
        RETURNING *`,
        [
          organizerId, venueId || null, eventName, description, eventCategory,
          eventType, ticketPrice || 0, capacity === 0 ? null : capacity, targetAudience,
          targetDepartmentId || null, targetFacultyId || null, eventDate || null,
          startTime || null, endTime || null, registrationDeadline || null, status,
          bankDetails || null, 
          targetFaculties ? JSON.stringify(targetFaculties) : null,
          targetDepartments ? JSON.stringify(targetDepartments) : null
        ]
      );

      const event = eventResult.rows[0];

      if (!isDraft) {
        // Create venue booking if venue selected
        if (venueId) {
          await pool.query(
            `INSERT INTO VenueBooking (venue_id, event_id, booking_date, start_time, end_time, status)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [venueId, event.event_id, eventDate, startTime, endTime, 'Pending']
          );
        }

        // ALWAYS create Venue Manager approval (Level 1)
        await pool.query(
          `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
           VALUES ($1, $2, $3, $4, $5)`,
          [event.event_id, 'VenueManager', 0, 1, 'Pending']
        );

        // If Entertainment event organized by Faculty, create multi-tier approvals
        if (eventCategory === 'Entertainment' && organizationType && organizationType.startsWith('Faculty')) {
          // Level 2: Treasurer
          await pool.query(
            `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
             VALUES ($1, $2, $3, $4, $5)`,
            [event.event_id, 'Treasurer', 0, 2, 'Pending']
          );

          // Level 3: Dean
          await pool.query(
            `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
             VALUES ($1, $2, $3, $4, $5)`,
            [event.event_id, 'Dean', 0, 3, 'Pending']
          );

          // Level 4: Vice Chancellor
          await pool.query(
            `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
             VALUES ($1, $2, $3, $4, $5)`,
            [event.event_id, 'ViceChancellor', 0, 4, 'Pending']
          );
        }
      }

      await pool.query('COMMIT');

      res.status(201).json({
        success: true,
        message: 'Event created successfully',
        data: event
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Create event error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get organizer's events
// @route   GET /api/events/my-events
// @access  Private (Organizer)
const getMyEvents = async (req, res) => {
  try {
    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    const result = await pool.query(
      `SELECT 
        e.*,
        v.venue_name,
        (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id AND r.registration_status = 'Confirmed') as registered_count,
        (SELECT COUNT(*) FROM Attendance a WHERE a.event_id = e.event_id) as checked_in_count,
        COALESCE((SELECT SUM(amount) FROM Payment p WHERE p.event_id = e.event_id AND p.verification_status = 'Verified'), 0) as total_collection
      FROM Event e
      LEFT JOIN Venue v ON e.venue_id = v.venue_id
      WHERE e.organizer_id = $1
      ORDER BY e.created_date DESC`,
      [organizerId]
    );

    // Fetch approval chain for each event
    const eventsWithApprovals = await Promise.all(
      result.rows.map(async (event) => {
        const approvals = await pool.query(
          `SELECT approval_level, approver_type, approval_status, approval_date, comments, rejection_reason
           FROM Approval
           WHERE event_id = $1
           ORDER BY approval_level ASC`,
          [event.event_id]
        );
        return { ...event, approvalChain: approvals.rows };
      })
    );

    res.json({ success: true, count: eventsWithApprovals.length, data: eventsWithApprovals });
  } catch (error) {
    console.error('Get my events error:', error);
    res.status(500).json({ success: false, message: 'Error fetching events' });
  }
};

// @desc    Get all faculties
// @route   GET /api/events/faculties
// @access  Public
const getFaculties = async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM Faculty ORDER BY faculty_name');
    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Get faculties error:', error);
    res.status(500).json({ success: false, message: 'Error fetching faculties' });
  }
};

// @desc    Get all departments
// @route   GET /api/events/departments
// @access  Public
const getDepartments = async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM Department ORDER BY department_name');
    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Get departments error:', error);
    res.status(500).json({ success: false, message: 'Error fetching departments' });
  }
};

// @desc    Get all venues
// @route   GET /api/events/venues
// @access  Public
const getVenues = async (req, res) => {
  try {
    const venuesResult = await pool.query('SELECT * FROM Venue ORDER BY venue_name');
    const venues = venuesResult.rows;

    const blockedResult = await pool.query(`
      SELECT 
        block_id, 
        venue_id, 
        blocked_by, 
        to_char(start_date, 'YYYY-MM-DD') as start_date, 
        to_char(end_date, 'YYYY-MM-DD') as end_date, 
        reason 
      FROM BlockedVenueDates
    `);
    const blockedDates = blockedResult.rows;

    const blockedMap = {};
    blockedDates.forEach(b => {
      if (!blockedMap[b.venue_id]) {
        blockedMap[b.venue_id] = [];
      }
      blockedMap[b.venue_id].push({
        start: b.start_date,
        end: b.end_date,
        reason: b.reason
      });
    });

    venues.forEach(v => {
      v.blockedDates = blockedMap[v.venue_id] || [];
    });

    res.json({ success: true, data: venues });
  } catch (error) {
    console.error('Get venues error:', error);
    res.status(500).json({ success: false, message: 'Error fetching venues' });
  }
};

// @desc    Delete a venue
// @route   DELETE /api/events/venues/:id
// @access  Private (Venue Manager only)
const deleteVenue = async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    // Set venue_id to NULL in Event table
    await client.query('UPDATE Event SET venue_id = NULL WHERE venue_id = $1', [id]);
    
    // Delete from Venue table (associated venuebooking and blockedvenuedates will cascade delete)
    const result = await client.query('DELETE FROM Venue WHERE venue_id = $1 RETURNING *', [id]);
    
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Venue not found' });
    }
    
    await client.query('COMMIT');
    res.json({ success: true, message: 'Venue deleted successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Delete venue error:', error);
    res.status(500).json({ success: false, message: 'Error deleting venue' });
  } finally {
    client.release();
  }
};

// @desc    Update a venue
// @route   PUT /api/events/venues/:id
// @access  Private (Venue Manager only)
const updateVenue = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, capacity, facilities } = req.body;
    
    // Format facilities to a comma-separated string if it's an array
    let facilitiesStr = facilities;
    if (Array.isArray(facilities)) {
      facilitiesStr = facilities.join(', ');
    }
    
    const result = await pool.query(
      `UPDATE Venue 
       SET venue_name = $1, capacity = $2, facilities = $3
       WHERE venue_id = $4 
       RETURNING *`,
      [name, capacity, facilitiesStr, id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Venue not found' });
    }
    
    res.json({ success: true, data: result.rows[0], message: 'Venue updated successfully' });
  } catch (error) {
    console.error('Update venue error:', error);
    res.status(500).json({ success: false, message: 'Error updating venue' });
  }
};

// @desc    Create a new venue
// @route   POST /api/events/venues
// @access  Private (Venue Manager only)
const createVenue = async (req, res) => {
  try {
    const { name, capacity, facilities } = req.body;
    const userId = req.user.user_id;

    // Get venue manager ID
    const managerRes = await pool.query(
      'SELECT venue_manager_id FROM VenueManager WHERE user_id = $1',
      [userId]
    );

    if (managerRes.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Only Venue Managers can add venues' });
    }

    const managedBy = managerRes.rows[0].venue_manager_id;

    // Format facilities to a comma-separated string if it's an array
    let facilitiesStr = facilities;
    if (Array.isArray(facilities)) {
      facilitiesStr = facilities.join(', ');
    }

    const result = await pool.query(
      `INSERT INTO Venue (venue_name, capacity, facilities, status, managed_by, location)
       VALUES ($1, $2, $3, 'Available', $4, '')
       RETURNING *`,
      [name, capacity, facilitiesStr, managedBy]
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
      message: 'Venue created successfully'
    });
  } catch (error) {
    console.error('Create venue error:', error);
    res.status(500).json({ success: false, message: 'Error creating venue' });
  }
};

// @desc    Block venue dates
// @route   POST /api/events/venues/:id/block
// @access  Private (Venue Manager only)
const blockVenueDates = async (req, res) => {
  const { id } = req.params;
  const { startDate, endDate, reason } = req.body;
  const userId = req.user.user_id;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Get venue manager ID
    const managerRes = await client.query(
      'SELECT venue_manager_id FROM VenueManager WHERE user_id = $1',
      [userId]
    );

    if (managerRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Only Venue Managers can block venues' });
    }

    const managedBy = managerRes.rows[0].venue_manager_id;

    // 2. Check for approved events in that venue during the time period
    const approvedRes = await client.query(
      `SELECT * FROM VenueBooking 
       WHERE venue_id = $1 
         AND status = 'Approved' 
         AND booking_date >= $2 
         AND booking_date <= $3`,
      [id, startDate, endDate]
    );

    if (approvedRes.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.json({
        success: false,
        message: 'Cannot block dates - approved events exist.'
      });
    }

    // 3. Insert record into BlockedVenueDates
    await client.query(
      `INSERT INTO BlockedVenueDates (venue_id, blocked_by, start_date, end_date, reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, managedBy, startDate, endDate, reason]
    );

    // 4. Update status of the Venue to 'Unavailable'
    await client.query(
      `UPDATE Venue SET status = 'Unavailable' WHERE venue_id = $1`,
      [id]
    );

    await client.query('COMMIT');
    res.json({ success: true, message: 'Venue dates blocked successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Block venue dates error:', error);
    res.status(500).json({ success: false, message: 'Error blocking venue dates' });
  } finally {
    client.release();
  }
};

// @desc    Unblock venue dates
// @route   POST /api/events/venues/:id/unblock
// @access  Private (Venue Manager only)
const unblockVenueDates = async (req, res) => {
  const { id } = req.params;
  const { startDate, endDate } = req.body;
  const userId = req.user.user_id;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Get venue manager ID
    const managerRes = await client.query(
      'SELECT venue_manager_id FROM VenueManager WHERE user_id = $1',
      [userId]
    );

    if (managerRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'Only Venue Managers can unblock venues' });
    }

    // 2. Delete the record from BlockedVenueDates
    const deleteRes = await client.query(
      `DELETE FROM BlockedVenueDates 
       WHERE venue_id = $1 
         AND start_date = $2 
         AND end_date = $3
       RETURNING *`,
      [id, startDate, endDate]
    );

    if (deleteRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Blocked record not found' });
    }

    // Check if there is any remaining active block for today's date
    const activeBlocksRes = await client.query(
      `SELECT * FROM BlockedVenueDates 
       WHERE venue_id = $1 
         AND CURRENT_DATE >= start_date 
         AND CURRENT_DATE <= end_date`,
      [id]
    );

    const newStatus = activeBlocksRes.rows.length > 0 ? 'Unavailable' : 'Available';

    await client.query(
      `UPDATE Venue SET status = $1 WHERE venue_id = $2`,
      [newStatus, id]
    );

    await client.query('COMMIT');
    res.json({ success: true, message: 'Venue dates unblocked successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Unblock venue dates error:', error);
    res.status(500).json({ success: false, message: 'Error unblocking venue dates' });
  } finally {
    client.release();
  }
};






// @desc    Update an event
// @route   PUT /api/events/:id
// @access  Private (Organizer only)
const updateEvent = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      eventName, description, eventCategory, eventType, ticketPrice,
      capacity, targetAudience, targetDepartmentId, targetFacultyId,
      eventDate, startTime, endTime, registrationDeadline, venueId,
      bankDetails, targetFaculties, targetDepartments, isDraft
    } = req.body;

    // Get organizer_id
    const organizerResult = await pool.query(
      'SELECT organizer_id, organization_type FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an approved organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;
    const organizationType = organizerResult.rows[0].organization_type;

    // Check if event exists and belongs to this organizer
    const eventCheck = await pool.query(
      'SELECT * FROM Event WHERE event_id = $1 AND organizer_id = $2',
      [id, organizerId]
    );

    if (eventCheck.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Event not found or not authorized' });
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      const status = isDraft ? 'Draft' : 'Pending Approval';

      // Update event
      const eventResult = await pool.query(
        `UPDATE Event SET 
          venue_id = $1, event_name = $2, description = $3, event_category = $4,
          event_type = $5, ticket_price = $6, capacity = $7, target_audience = $8,
          target_department_id = $9, target_faculty_id = $10, event_date = $11,
          start_time = $12, end_time = $13, registration_deadline = $14, status = $15,
          bank_details = $16, target_faculties = $17, target_departments = $18
         WHERE event_id = $19 AND organizer_id = $20
         RETURNING *`,
        [
          venueId || null, eventName, description, eventCategory,
          eventType, ticketPrice || 0, capacity === 0 ? null : capacity, targetAudience,
          targetDepartmentId || null, targetFacultyId || null, eventDate || null,
          startTime || null, endTime || null, registrationDeadline || null, status,
          bankDetails || null, 
          targetFaculties ? JSON.stringify(targetFaculties) : null,
          targetDepartments ? JSON.stringify(targetDepartments) : null,
          id, organizerId
        ]
      );

      const event = eventResult.rows[0];

      if (!isDraft) {
        // Clear old bookings and approvals
        await pool.query('DELETE FROM VenueBooking WHERE event_id = $1', [id]);
        await pool.query('DELETE FROM Approval WHERE event_id = $1', [id]);

        // Create venue booking if venue selected
        if (venueId) {
          await pool.query(
            `INSERT INTO VenueBooking (venue_id, event_id, booking_date, start_time, end_time, status)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [venueId, event.event_id, eventDate, startTime, endTime, 'Pending']
          );
        }

        // ALWAYS create Venue Manager approval (Level 1)
        await pool.query(
          `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
           VALUES ($1, $2, $3, $4, $5)`,
          [event.event_id, 'VenueManager', 0, 1, 'Pending']
        );

        // If Entertainment event organized by Faculty, create multi-tier approvals
        if (eventCategory === 'Entertainment' && organizationType && organizationType.startsWith('Faculty')) {
          // Level 2: Treasurer
          await pool.query(
            `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
             VALUES ($1, $2, $3, $4, $5)`,
            [event.event_id, 'Treasurer', 0, 2, 'Pending']
          );

          // Level 3: Dean
          await pool.query(
            `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
             VALUES ($1, $2, $3, $4, $5)`,
            [event.event_id, 'Dean', 0, 3, 'Pending']
          );

          // Level 4: Vice Chancellor
          await pool.query(
            `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
             VALUES ($1, $2, $3, $4, $5)`,
            [event.event_id, 'ViceChancellor', 0, 4, 'Pending']
          );
        }
      }

      await pool.query('COMMIT');

      res.json({
        success: true,
        message: 'Event updated successfully',
        data: event
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Update event error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getAllEvents,
  getEventById,
  createEvent,
  getMyEvents,
  getFaculties,
  getDepartments,
  getVenues,
  updateEvent,
  deleteVenue,
  updateVenue,
  createVenue,
  blockVenueDates,
  unblockVenueDates
};
