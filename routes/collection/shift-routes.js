const express = require("express");
const router = express.Router();
const authenticate = require("../../middleware/auth.middleware");
const checkRole = require("../../middleware/role.middleware");
const { ROLES } = require("../../constants/user-roles");
const shiftEp = require("../../end-point/collection/shift-ep");

const ALLOWED_COLLECTION_ROLES = [
  ROLES.COLLECTION_MANAGER,
  ROLES.COLLECTION_OFFICER,
];

router.get(
  "/status",
  authenticate,
  checkRole(ALLOWED_COLLECTION_ROLES),
  shiftEp.getShiftStatus
);

router.post(
  "/end-request",
  authenticate,
  checkRole([ROLES.COLLECTION_MANAGER]),
  shiftEp.requestEndShift
);

module.exports = router;
