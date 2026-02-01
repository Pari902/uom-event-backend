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
      eventDate, startTime, endTime, registrationDeadline, venueId
    } = req.body;

    // Get organizer_id
    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an approved organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Insert event
      const eventResult = await pool.query(
        `INSERT INTO Event (
          organizer_id, venue_id, event_name, description, event_category,
          event_type, ticket_price, capacity, target_audience,
          target_department_id, target_faculty_id, event_date,
          start_time, end_time, registration_deadline, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
        RETURNING *`,
        [
          organizerId, venueId, eventName, description, eventCategory,
          eventType, ticketPrice || 0, capacity, targetAudience,
          targetDepartmentId, targetFacultyId, eventDate,
          startTime, endTime, registrationDeadline, 'Pending Approval'
        ]
      );

      const event = eventResult.rows[0];

      // Create venue booking if venue selected
      if (venueId) {
        await pool.query(
          `INSERT INTO VenueBooking (venue_id, event_id, booking_date, start_time, end_time, status)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [venueId, event.event_id, eventDate, startTime, endTime, 'Pending']
        );
      }

      // ALWAYS create Venue Manager approval (Level 1) if venue selected
      if (venueId) {
        await pool.query(
          `INSERT INTO Approval (event_id, approver_type, approver_id, approval_level, approval_status)
           VALUES ($1, $2, $3, $4, $5)`,
          [event.event_id, 'VenueManager', 0, 1, 'Pending']
        );
      }

      // If Entertainment event, create multi-tier approvals (Levels 2-4)
      if (eventCategory === 'Entertainment') {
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

    const result = await pool.query(
      `SELECT 
        e.*,
        v.venue_name,
        (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id) as registered_count
      FROM Event e
      LEFT JOIN Venue v ON e.venue_id = v.venue_id
      WHERE e.organizer_id = $1
      ORDER BY e.created_date DESC`,
      [organizerResult.rows[0].organizer_id]
    );

    res.json({ success: true, count: result.rows.length, data: result.rows });
  } catch (error) {
    console.error('Get my events error:', error);
    res.status(500).json({ success: false, message: 'Error fetching events' });
  }
};

module.exports = {
  getAllEvents,
  getEventById,
  createEvent,
  getMyEvents
};
