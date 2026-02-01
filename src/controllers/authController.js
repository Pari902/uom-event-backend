const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');

// Generate JWT token
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE
  });
};

// @desc    Register new user
// @route   POST /api/auth/register
// @access  Public
const register = async (req, res) => {
  try {
    const { 
      email, 
      password, 
      firstName, 
      lastName, 
      phoneNumber, 
      userType,
      // Student specific
      indexNumber,
      departmentId,
      facultyId,
      yearOfStudy,
      enrollmentYear,
      // Organizer specific
      organizationType
    } = req.body;

    // Validation
    if (!email || !password || !firstName || !lastName || !userType) {
      return res.status(400).json({ 
        success: false, 
        message: 'Please provide all required fields' 
      });
    }

    // Check if email format is correct (@uom.lk)
    if (!email.endsWith('@uom.lk')) {
      return res.status(400).json({ 
        success: false, 
        message: 'Only UoM email addresses are allowed (@uom.lk)' 
      });
    }

    // Check if user already exists
    const existingUser = await pool.query(
      'SELECT * FROM "User" WHERE email = $1',
      [email]
    );

    if (existingUser.rows.length > 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'Email already registered' 
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // Begin transaction
    await pool.query('BEGIN');

    try {
      // Insert user
      const userResult = await pool.query(
        `INSERT INTO "User" (email, password_hash, first_name, last_name, phone_number, user_type, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING user_id, email, first_name, last_name, user_type, status`,
        [email, passwordHash, firstName, lastName, phoneNumber, userType, 'Active']
      );

      const user = userResult.rows[0];

      // Insert into specific user type table
      if (userType === 'Student') {
        if (!indexNumber || !departmentId || !facultyId || !yearOfStudy || !enrollmentYear) {
          throw new Error('Student registration requires index number, department, faculty, year and enrollment year');
        }

        await pool.query(
          `INSERT INTO Student (user_id, index_number, department_id, faculty_id, year_of_study, enrollment_year)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [user.user_id, indexNumber, departmentId, facultyId, yearOfStudy, enrollmentYear]
        );
      } else if (userType === 'Organizer') {
        if (!organizationType) {
          throw new Error('Organizer registration requires organization type');
        }

        await pool.query(
          `INSERT INTO Organizer (user_id, organization_type, department_id, approval_status)
           VALUES ($1, $2, $3, $4)`,
          [user.user_id, organizationType, departmentId || null, 'Pending']
        );
      }

      // Commit transaction
      await pool.query('COMMIT');

      // Generate token
      const token = generateToken(user.user_id);

      res.status(201).json({
        success: true,
        message: 'User registered successfully',
        data: {
          user,
          token
        }
      });
    } catch (error) {
      // Rollback on error
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message || 'Error registering user' 
    });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validation
    if (!email || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'Please provide email and password' 
      });
    }

    // Check if user exists
    const result = await pool.query(
      'SELECT * FROM "User" WHERE email = $1',
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid credentials' 
      });
    }

    const user = result.rows[0];

    // Check if user is active
    if (user.status !== 'Active') {
      return res.status(401).json({ 
        success: false, 
        message: 'Account is not active. Please contact administrator.' 
      });
    }

    // Check password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);

    if (!isPasswordValid) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid credentials' 
      });
    }

    // Update last login
    await pool.query(
      'UPDATE "User" SET last_login = CURRENT_TIMESTAMP WHERE user_id = $1',
      [user.user_id]
    );

    // Generate token
    const token = generateToken(user.user_id);

    // Remove password from response
    delete user.password_hash;

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user,
        token
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error logging in' 
    });
  }
};

// @desc    Get current logged in user
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  try {
    // req.user is set by protect middleware
    const userId = req.user.user_id;
    const userType = req.user.user_type;

    let userData = { ...req.user };

    // Get additional data based on user type
    if (userType === 'Student') {
      const studentData = await pool.query(
        `SELECT s.*, d.department_name, f.faculty_name 
         FROM Student s
         JOIN Department d ON s.department_id = d.department_id
         JOIN Faculty f ON s.faculty_id = f.faculty_id
         WHERE s.user_id = $1`,
        [userId]
      );
      userData.studentInfo = studentData.rows[0];
    } else if (userType === 'Organizer') {
      const organizerData = await pool.query(
        'SELECT * FROM Organizer WHERE user_id = $1',
        [userId]
      );
      userData.organizerInfo = organizerData.rows[0];
    }

    res.json({
      success: true,
      data: userData
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching user data' 
    });
  }
};

module.exports = {
  register,
  login,
  getMe
};