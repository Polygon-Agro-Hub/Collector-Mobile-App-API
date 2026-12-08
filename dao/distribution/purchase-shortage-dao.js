const db = require("../../startup/database");

const BUSINESS_UTC_OFFSET = "+05:30";
const COLOMBO_OFFSET_MS = 330 * 60 * 1000;

function getColomboTodayYmd() {
  return new Date(Date.now() + COLOMBO_OFFSET_MS).toISOString().slice(0, 10);
}

function computeDeadlineInfo(collectionDateYmd) {
  if (!collectionDateYmd) return null;
  const [y, m, d] = collectionDateYmd.split("-").map(Number);
  const nextDayUtc = new Date(Date.UTC(y, m - 1, d + 1));
  const deadlineDateYmd = nextDayUtc.toISOString().slice(0, 10);

  const collectionDateDisplay = collectionDateYmd.replace(/-/g, "/");
  const deadlineDateDisplay = deadlineDateYmd.replace(/-/g, "/");
  const deadlineAt = `${deadlineDateYmd}T12:00:00${BUSINESS_UTC_OFFSET}`;
  const deadlineMs = Date.parse(deadlineAt);

  return {
    collectionDate: collectionDateYmd,
    collectionDateDisplay,
    deadlineDate: deadlineDateYmd,
    deadlineDateDisplay,
    deadlineAt,
    deadlineMs,
    isExpired: Date.now() >= deadlineMs,
  };
}

exports.getColomboTodayYmd = getColomboTodayYmd;
exports.computeDeadlineInfo = computeDeadlineInfo;

exports.getShortagesForOfficer = async (officerId, filterDate) => {
  const targetDate = filterDate || getColomboTodayYmd();

  const sql = `
    SELECT 
      sa.id AS srtAssignId,
      sa.status AS assignStatus,
      s.mpItemId,
      s.shortageQty,
      s.createdAt AS shortageCreatedAt,
      DATE_FORMAT(CONVERT_TZ(s.createdAt, '+00:00', '+05:30'), '%Y-%m-%d') AS collectionDate,
      sa.qty,
      sa.ceilling AS ceilingPercent,
      mi.displayName AS name,
      cv.image,
      mp.price AS gradeAPrice,
      COALESCE(sp.totalPrchQty, 0) AS prchQty,
      sp.lastPrchPrice AS prchPrice,
      sp.lastSlip AS slip,
      sp.reqStatus
    FROM collection_officer.shortageassigned sa
    INNER JOIN collection_officer.shortage s ON sa.shortageassigned = s.id
    INNER JOIN marketplaceitems mi ON s.mpItemId = mi.id
    LEFT JOIN plant_care.cropvariety cv ON mi.varietyId = cv.id
    LEFT JOIN collection_officer.marketprice mp ON mp.id = (
      SELECT MAX(id) FROM collection_officer.marketprice 
      WHERE varietyId = mi.varietyId AND grade = 'A'
    )
    LEFT JOIN (
      SELECT 
        srtAssignId,
        SUM(prchQty) AS totalPrchQty,
        MAX(prchPrice) AS lastPrchPrice,
        MAX(slip) AS lastSlip,
        MAX(reqStatus) AS reqStatus
      FROM collection_officer.shortagepurchase
      GROUP BY srtAssignId
    ) sp ON sa.id = sp.srtAssignId
    WHERE sa.status = 'Finalize'
      AND sa.assignOfficerId = ?
      AND sa.assignOfficerId IS NOT NULL
      AND DATE(CONVERT_TZ(s.createdAt, '+00:00', '+05:30')) = ?
    ORDER BY sa.id DESC;
  `;

  const [rows] = await db.collectionofficer.promise().query(sql, [officerId, targetDate]);

  return rows.map((row) => {
    const gradeAPrice = row.gradeAPrice ? parseFloat(row.gradeAPrice) : 200;
    const ceilingPercent = row.ceilingPercent ? parseFloat(row.ceilingPercent) : 0;
    const calculatedCeilingPrice = gradeAPrice + (gradeAPrice * (ceilingPercent / 100));

    const assignedQty = parseFloat(row.qty || 0);
    const prchQty = parseFloat(row.prchQty || 0);
    const remainingKg = Math.max(0, assignedQty - prchQty);

    const isCompleted = remainingKg === 0;
    const deadlineInfo = computeDeadlineInfo(row.collectionDate);

    return {
      srtAssignId: row.srtAssignId,
      mpItemId: row.mpItemId,
      name: row.name,
      assignedQty: assignedQty,
      kg: remainingKg,
      shortageQty: parseFloat(row.shortageQty || 0),
      shortageCreatedAt: row.shortageCreatedAt,
      collectionDate: deadlineInfo?.collectionDate || null,
      collectionDateDisplay: deadlineInfo?.collectionDateDisplay || null,
      deadlineDate: deadlineInfo?.deadlineDate || null,
      deadlineDateDisplay: deadlineInfo?.deadlineDateDisplay || null,
      deadlineAt: deadlineInfo?.deadlineAt || null,
      deadlineMs: deadlineInfo?.deadlineMs || null,
      isExpired: deadlineInfo?.isExpired ?? false,
      ceilingPercent: ceilingPercent,
      ceilingPrice: parseFloat(calculatedCeilingPrice.toFixed(2)),
      gradeAPrice: gradeAPrice,
      image: row.image || "https://images.unsplash.com/photo-1570586437263-ab629fccc818?w=200&auto=format&fit=crop&q=80",
      reqStatus: row.reqStatus || (isCompleted ? "Completed" : "Pending"),
      assignStatus: row.assignStatus,
      prchQty: prchQty,
      prchPrice: row.prchPrice ? parseFloat(row.prchPrice) : null,
      slip: row.slip || null,
    };
  });
};


exports.submitShortagePurchase = async ({
  srtAssignId,
  prchQty,
  prchPrice,
  slip,
  reqStatus = "Pending",
}) => {
  const checkSql = `
    SELECT 
      sa.qty AS assignedQty, 
      COALESCE(SUM(sp.prchQty), 0) AS existingPrchQty,
      DATE_FORMAT(CONVERT_TZ(s.createdAt, '+00:00', '+05:30'), '%Y-%m-%d') AS collectionDate
    FROM collection_officer.shortageassigned sa
    INNER JOIN collection_officer.shortage s ON sa.shortageassigned = s.id
    LEFT JOIN collection_officer.shortagepurchase sp ON sa.id = sp.srtAssignId
    WHERE sa.id = ?
    GROUP BY sa.id, s.createdAt;
  `;

  const [checkRows] = await db.collectionofficer.promise().query(checkSql, [srtAssignId]);

  if (checkRows.length === 0) {
    const err = new Error("Shortage assignment not found");
    err.statusCode = 404;
    throw err;
  }

  const deadlineInfo = computeDeadlineInfo(checkRows[0].collectionDate);
  if (deadlineInfo && deadlineInfo.isExpired) {
    const err = new Error(
      `The shortage for ${deadlineInfo.collectionDateDisplay} cannot be collected after 12:00 PM on ${deadlineInfo.deadlineDateDisplay}.`
    );
    err.statusCode = 403;
    err.code = "DEADLINE_EXCEEDED";
    err.collectionDateDisplay = deadlineInfo.collectionDateDisplay;
    err.deadlineDateDisplay = deadlineInfo.deadlineDateDisplay;
    throw err;
  }

  const assignedQty = parseFloat(checkRows[0].assignedQty || 0);
  const existingPrchQty = parseFloat(checkRows[0].existingPrchQty || 0);
  const remainingKg = Math.max(0, assignedQty - existingPrchQty);

  if (prchQty > remainingKg) {
    const err = new Error(
      `Purchased quantity (${prchQty} kg) exceeds remaining assigned shortage (${remainingKg} kg)`
    );
    err.statusCode = 400;
    throw err;
  }

  const sql = `
    INSERT INTO collection_officer.shortagepurchase 
      (srtAssignId, prchQty, prchPrice, slip, reqStatus)
    VALUES (?, ?, ?, ?, ?);
  `;

  const [result] = await db.collectionofficer.promise().query(sql, [
    srtAssignId,
    prchQty,
    prchPrice,
    slip || null,
    reqStatus || "Pending",
  ]);

  return result;
};
