const axios = require("axios");
const shiftDao = require("../../dao/collection/shift-dao");
const {
  getEndShiftSmsContacts,
  resolveShiftEnvironment,
  SHIFT_WINDOW_START_HOUR,
  SHIFT_WINDOW_START_MINUTE,
} = require("../../constants/shift-config");

const normalizeSmsPhone = (phone) => {
  const raw = String(phone || "").replace(/[\s-]+/g, "");
  if (!raw) return "";
  if (raw.startsWith("+")) return raw;
  if (raw.startsWith("0")) return `+94${raw.replace(/^0+/, "")}`;
  if (raw.length === 9 && raw.startsWith("7")) return `+94${raw}`;
  return `+${raw}`;
};

const getColomboTimeInfo = () => {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(now).reduce((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});

  const hour = parseInt(parts.hour, 10) % 24;
  const minute = parseInt(parts.minute, 10);
  const totalMinutes = hour * 60 + minute;
  const startMinutes = SHIFT_WINDOW_START_HOUR * 60 + SHIFT_WINDOW_START_MINUTE; // 12:01 PM = 721

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
    hour,
    minute,
    withinShiftWindow: totalMinutes >= startMinutes && totalMinutes <= 23 * 60 + 59,
  };
};

const sendEndShiftSms = async (centreCode, centreName, requestHost = "") => {
  const env = resolveShiftEnvironment(requestHost);
  const contacts = getEndShiftSmsContacts(requestHost);
  const cleanPhones = Array.from(
    new Set(contacts.map(normalizeSmsPhone).filter(Boolean))
  );

  if (cleanPhones.length === 0) {
    throw new Error("No valid SMS contact numbers configured for end shift request.");
  }

  const message = `${centreCode}-${centreName} has requested to end the collection shift for today.`;

  const apiUrl = "https://api.getshoutout.com/coreservice/messages";
  const headers = {
    Authorization: `Apikey ${process.env.SHOUTOUT_API_KEY}`,
    "Content-Type": "application/json",
  };
  const body = {
    source: "Polygon",
    destinations: cleanPhones,
    content: { sms: message },
    transports: ["sms"],
  };

  console.log(
    `[ShiftSMS] Sending end shift SMS (${env}) to: ${cleanPhones.join(", ")}`
  );
  const response = await axios.post(apiUrl, body, { headers, timeout: 10000 });
  return response.data;
};

exports.getShiftStatus = async (req, res) => {
  try {
    const officerId = req.user?.id;
    if (!officerId) {
      return res.status(401).json({
        success: false,
        message: "Officer authentication required.",
      });
    }

    const context = await shiftDao.getOfficerCenterContext(officerId);
    if (!context || !context.comCenId) {
      return res.status(404).json({
        success: false,
        message: "Collection centre context not found for this officer.",
      });
    }

    const shift = await shiftDao.getTodayShiftByComCenId(context.comCenId);
    const colombo = getColomboTimeInfo();
    const hasShiftAssigned = Boolean(shift);

    return res.status(200).json({
      success: true,
      data: {
        comCenId: context.comCenId,
        centreCode: context.centreCode,
        centreName: context.centreName,
        hasShiftAssigned,
        shiftId: shift?.id || null,
        isEnded: hasShiftAssigned ? Number(shift.isEnded) : 0,
        isClosed: hasShiftAssigned ? Number(shift.isClosed) : 0,
        reqOfficerId: shift?.reqOfficerId || null,
        reqAt: shift?.reqAt || null,
        assignDate: shift?.assignDate || colombo.date,
        withinShiftWindow: colombo.withinShiftWindow,
        serverTimeColombo: colombo.time,
      },
    });
  } catch (error) {
    console.error("Error in getShiftStatus:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch shift status.",
    });
  }
};

exports.requestEndShift = async (req, res) => {
  try {
    const authOfficerId = req.user?.id;
    const bodyOfficerId = req.body?.officerId;
    const effectiveOfficerId = Number(bodyOfficerId || authOfficerId);

    if (!authOfficerId || !effectiveOfficerId || isNaN(effectiveOfficerId)) {
      return res.status(400).json({
        success: false,
        message: "Valid officer ID is required.",
      });
    }

    if (Number(authOfficerId) !== effectiveOfficerId) {
      return res.status(403).json({
        success: false,
        message: "Officer ID does not match authenticated user.",
      });
    }

    const colombo = getColomboTimeInfo();
    if (!colombo.withinShiftWindow) {
      return res.status(400).json({
        success: false,
        message: "End shift requests are only available between 12:01 PM and 12:00 AM.",
        withinShiftWindow: false,
      });
    }

    const context = await shiftDao.getOfficerCenterContext(effectiveOfficerId);
    if (!context || !context.comCenId) {
      return res.status(404).json({
        success: false,
        message: "Collection centre context not found for this officer.",
      });
    }

    const existingShift = await shiftDao.getTodayShiftByComCenId(context.comCenId);
    if (!existingShift) {
      return res.status(404).json({
        success: false,
        hasShiftAssigned: false,
        message: "No collection shift is assigned for your centre today.",
      });
    }

    if (Number(existingShift.isEnded) === 1) {
      return res.status(409).json({
        success: false,
        alreadyEnded: true,
        message: "Collection shift has already ended for today.",
        data: {
          comCenId: context.comCenId,
          isEnded: 1,
          reqOfficerId: existingShift.reqOfficerId,
          reqAt: existingShift.reqAt,
        },
      });
    }

    await shiftDao.markShiftAsEnded(context.comCenId, effectiveOfficerId);
    const updatedShift = await shiftDao.getTodayShiftByComCenId(context.comCenId);

    const requestHost = req.headers?.["x-forwarded-host"] || req.get?.("host") || "";
    let smsSent = false;
    try {
      await sendEndShiftSms(
        context.centreCode || "",
        context.centreName || "",
        requestHost
      );
      smsSent = true;
    } catch (smsErr) {
      console.error(
        "Error sending end shift SMS:",
        smsErr?.response?.data || smsErr.message
      );
    }

    return res.status(200).json({
      success: true,
      message: "Shift end request submitted successfully.",
      smsSent,
      data: {
        comCenId: context.comCenId,
        centreCode: context.centreCode,
        centreName: context.centreName,
        reqOfficerId: effectiveOfficerId,
        isEnded: 1,
        isClosed: updatedShift ? Number(updatedShift.isClosed) : 0,
        reqAt: updatedShift?.reqAt || new Date().toISOString(),
        assignDate: updatedShift?.assignDate || colombo.date,
      },
    });
  } catch (error) {
    console.error("Error in requestEndShift:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to process end shift request.",
    });
  }
};
