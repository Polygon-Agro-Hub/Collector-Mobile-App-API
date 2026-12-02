// Backend constants for End Shift Request feature

// Contact number to receive SMS when a Collection Centre requests to end shift
const END_SHIFT_REQ_SMS_CONTACT = "+94713747929"; //QA Hashini - Polygon

// Allowed time window in Asia/Colombo (UTC+05:30): 12:01 PM to 12:00 AM (23:59)
const SHIFT_WINDOW_START_HOUR = 12;
const SHIFT_WINDOW_START_MINUTE = 1;

module.exports = {
  END_SHIFT_REQ_SMS_CONTACT,
  SHIFT_WINDOW_START_HOUR,
  SHIFT_WINDOW_START_MINUTE,
};
