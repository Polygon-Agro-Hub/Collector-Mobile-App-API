const { collectionofficer } = require("../../startup/database");

/**
 * Resolve the officer's companyCenterId (comCenId), centre code (regCode), and centre name.
 */
exports.getOfficerCenterContext = (officerId) => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        co.id AS officerId,
        co.centerId,
        co.companyId,
        cc.id AS comCenId,
        clc.regCode AS centreCode,
        clc.centerName AS centreName
      FROM collectionofficer co
      INNER JOIN companycenter cc
        ON cc.centerId = co.centerId AND cc.companyId = co.companyId
      INNER JOIN collectioncenter clc
        ON clc.id = co.centerId
      WHERE co.id = ?
      LIMIT 1
    `;

    collectionofficer.query(sql, [officerId], (err, results) => {
      if (err) {
        console.error("Database error in getOfficerCenterContext:", err.message);
        return reject(new Error("Failed to resolve officer collection centre."));
      }
      resolve(results[0] || null);
    });
  });
};

/**
 * Fetch today's (Asia/Colombo) shift record from collectioncentershift for a comCenId.
 */
exports.getTodayShiftByComCenId = (comCenId) => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        id,
        comCenId,
        reqOfficerId,
        isEnded,
        isClosed,
        DATE_FORMAT(assignDate, '%Y-%m-%d') AS assignDate,
        reqAt,
        createdAt
      FROM collectioncentershift
      WHERE comCenId = ?
        AND assignDate = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))
      ORDER BY id DESC
      LIMIT 1
    `;

    collectionofficer.query(sql, [comCenId], (err, results) => {
      if (err) {
        console.error("Database error in getTodayShiftByComCenId:", err.message);
        return reject(new Error("Failed to fetch shift status."));
      }
      resolve(results[0] || null);
    });
  });
};

/**
 * Update today's row in collectioncentershift setting isEnded = 1, reqOfficerId, and reqAt = NOW().
 * Falls back to inserting today's row if none was pre-created for this comCenId.
 */
exports.markShiftAsEnded = (comCenId, reqOfficerId) => {
  return new Promise((resolve, reject) => {
    const updateSql = `
      UPDATE collectioncentershift
      SET isEnded = 1,
          reqOfficerId = ?,
          reqAt = NOW()
      WHERE comCenId = ?
        AND assignDate = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))
    `;

    collectionofficer.query(updateSql, [reqOfficerId, comCenId], (err, result) => {
      if (err) {
        console.error("Database error in markShiftAsEnded (update):", err.message);
        return reject(new Error("Failed to update shift end status."));
      }

      if (result.affectedRows > 0) {
        return resolve({ updated: true, affectedRows: result.affectedRows });
      }

      const insertSql = `
        INSERT INTO collectioncentershift
          (comCenId, reqOfficerId, isEnded, isClosed, assignDate, reqAt, createdAt)
        VALUES
          (?, ?, 1, 0, DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30')), NOW(), NOW())
      `;

      collectionofficer.query(insertSql, [comCenId, reqOfficerId], (insErr, insResult) => {
        if (insErr) {
          console.error("Database error in markShiftAsEnded (insert):", insErr.message);
          return reject(new Error("Failed to create shift end record."));
        }
        resolve({ updated: false, insertedId: insResult.insertId, affectedRows: 1 });
      });
    });
  });
};
