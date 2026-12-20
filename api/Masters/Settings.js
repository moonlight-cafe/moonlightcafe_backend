import { Config, Methods, MainDB } from "../../config/Init.js";
import _SettingsModel from "../../model/SettingsModel.js";
import _Employees from "../../model/Employees.js";
import _Userroles from "../../model/Userroles.js";

const ObjectId = Methods.getObjectId();

const COLLECTION = "tblcafe_settings";
const SETTINGS_KEY = "global";
const CACHE_TTL_MS = 60 * 1000;

const VALID_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_FULL_NAMES = {
        Mon: "Monday",
        Tue: "Tuesday",
        Wed: "Wednesday",
        Thu: "Thursday",
        Fri: "Friday",
        Sat: "Saturday",
        Sun: "Sunday"
};
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const DEFAULT_SETTINGS = {
        key: SETTINGS_KEY,
        isShopOpen: true,
        manualOverride: {
                mode: null,
                slotKey: null,
                setAt: null,
                setBy: ""
        },
        closedMessage: "We are currently closed. Please check back during operating hours.",
        openingTime: "10:00",
        closingTime: "23:00",
        openDays: [...VALID_DAYS],
        breaks: [],
        cafeName: "Moonlight Cafe",
        tagline: "Crafted flavors under the moonlight",
        phone: "",
        email: "",
        address: "",
        gstin: "",
        enableDineIn: true,
        enableTakeAway: true,
        enableReservations: true,

        allowTax: true,
        dineInTax: 5,
        takeAwayTax: 10,
        enableServiceCharge: false,
        serviceChargePercent: 0,
        enableTip: true,
        maxTipAmount: 999,
        invoicePrefix: "MC-",
        receiptFooter: "Thank you for visiting Moonlight Cafe!",

        upiId: "jainilam75-1@okhdfcbank",
        upiPayeeName: "Moonlight Cafe",
        enableCashDineIn: true,
        enableUpiDineIn: true,
        enableOnlineDineIn: true,
        enableCashTakeAway: true,
        enableUpiTakeAway: true,
        enableOnlineTakeAway: true,
        requireCashierApproval: true
};

const STRING_FIELDS = [
        "closedMessage",
        "openingTime",
        "closingTime",
        "cafeName",
        "tagline",
        "phone",
        "email",
        "address",
        "gstin",
        "invoicePrefix",
        "receiptFooter",
        "upiId",
        "upiPayeeName"
];

const BOOLEAN_FIELDS = [
        "enableDineIn",
        "enableTakeAway",
        "enableReservations",
        "allowTax",
        "enableServiceCharge",
        "enableTip",
        "enableCashDineIn",
        "enableUpiDineIn",
        "enableOnlineDineIn",
        "enableCashTakeAway",
        "enableUpiTakeAway",
        "enableOnlineTakeAway",
        "requireCashierApproval"
];

const PERCENT_FIELDS = ["dineInTax", "takeAwayTax", "serviceChargePercent"];

let settingsCache = { data: null, expiresAt: 0 };

const formatTime12h = (hhmm) => {
        if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return "";
        const [hStr, mStr] = hhmm.split(":");
        const h24 = parseInt(hStr, 10);
        const period = h24 >= 12 ? "PM" : "AM";
        const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
        return `${String(h12).padStart(2, "0")}:${mStr} ${period}`;
};

const getCurrentISTInfo = () => {
        try {
                const now = new Date();
                const parts = new Intl.DateTimeFormat("en-GB", {
                        timeZone: "Asia/Kolkata",
                        year: "numeric",
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                        weekday: "short",
                        hour12: false
                }).formatToParts(now);
                const get = (t) => parts.find((p) => p.type === t)?.value || "";
                const h = parseInt(get("hour") || "0", 10);
                const m = parseInt(get("minute") || "0", 10);
                const rawDay = get("weekday");
                const dayCode = VALID_DAYS.find((d) => rawDay.toLowerCase().startsWith(d.toLowerCase())) || VALID_DAYS[(now.getDay() + 6) % 7];
                const dateIST = `${get("year")}-${get("month")}-${get("day")}`;
                return { nowMins: (h % 24) * 60 + m, dayCode, dateIST };
        } catch {
                const now = new Date();
                const pad = (n) => String(n).padStart(2, "0");
                const dateIST = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
                return {
                        nowMins: now.getHours() * 60 + now.getMinutes(),
                        dayCode: VALID_DAYS[(now.getDay() + 6) % 7],
                        dateIST
                };
        }
};

const toMinutes = (hhmm, fallbackMins = 0) => {
        if (!hhmm || !TIME_RE.test(hhmm)) return fallbackMins;
        const [h, m] = hhmm.split(":").map((n) => parseInt(n, 10));
        return h * 60 + m;
};

const isWithinWindow = (nowMins, startMins, endMins) => {
        if (startMins < endMins) {
                return nowMins >= startMins && nowMins < endMins;
        }
        if (startMins > endMins) {
                // Overnight window (e.g. 18:00 -> 02:00)
                return nowMins >= startMins || nowMins < endMins;
        }
        return false;
};

const formatOpenDaysSummary = (days) => {
        if (!Array.isArray(days) || days.length === 0) return "None";
        if (days.length === 7) return "Every day";
        const ordered = VALID_DAYS.filter((d) => days.includes(d));
        return ordered.join(", ");
};

const normalizeOpenDays = (days) => {
        if (!Array.isArray(days)) return [...VALID_DAYS];
        const set = new Set(
                days
                        .map((d) => String(d || "").trim())
                        .filter((d) => VALID_DAYS.includes(d))
        );
        return VALID_DAYS.filter((d) => set.has(d));
};

const normalizeBreaks = (breaks) => {
        if (!Array.isArray(breaks)) return [];
        return breaks
                .filter((b) => b && typeof b === "object")
                .map((b) => ({
                        label: String(b.label || "").trim(),
                        startTime: String(b.startTime || "").trim(),
                        endTime: String(b.endTime || "").trim(),
                        isActive: b.isActive !== false
                }));
};

const checkIsOwnerOrSuperAdmin = async (uid) => {
        if (!uid) return { isOwner: false, employee: null };
        try {
                const empRes = await MainDB.getmenual(
                        "tblcafe_employees",
                        new _Employees(),
                        [{ $match: { _id: new ObjectId(uid) } }, { $project: { _id: 1, name: 1, role: 1, roleid: 1 } }]
                );
                const employee = empRes?.ResultData?.[0] || null;
                if (!employee) return { isOwner: false, employee: null };

                const roleIdStr = employee.roleid ? employee.roleid.toString() : "";
                if (Config.superadminroleid && roleIdStr === Config.superadminroleid.toString()) {
                        return { isOwner: true, employee };
                }

                let roleName = employee.role || "";
                if (!roleName && employee.roleid) {
                        const roleRes = await MainDB.getmenual(
                                "tblcafe_userroles",
                                new _Userroles(),
                                [{ $match: { _id: new ObjectId(employee.roleid) } }]
                        );
                        roleName = roleRes?.ResultData?.[0]?.role || "";
                }

                const isOwner = /\b(owner|super\s*admin)\b/i.test(roleName);
                return { isOwner, employee };
        } catch {
                return { isOwner: false, employee: null };
        }
};

export const evaluateCafeStatus = (settings = DEFAULT_SETTINGS) => {
        const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
        const openStr = TIME_RE.test(s.openingTime) ? s.openingTime : "10:00";
        const closeStr = TIME_RE.test(s.closingTime) ? s.closingTime : "23:00";
        const openDays = Array.isArray(s.openDays) ? normalizeOpenDays(s.openDays) : [...VALID_DAYS];
        const breaks = normalizeBreaks(s.breaks);
        const openLabel = formatTime12h(openStr);
        const closeLabel = formatTime12h(closeStr);
        const hoursText = openLabel && closeLabel ? `${openLabel} – ${closeLabel}` : "";
        const openDaysText = formatOpenDaysSummary(openDays);
        const baseClosedMsg =
                s.closedMessage || "We are currently closed. Please check back during operating hours.";
        const { nowMins, dayCode, dateIST } = getCurrentISTInfo();

        // 1. Evaluate raw schedule state + slotKey (auto-expires overrides on boundary change)
        let scheduleOpen = true;
        let scheduleReason = "open";
        let scheduleHoursText = hoursText;
        let scheduleMessage = "";
        let activeBreak = null;
        let slotKey = `open:${dateIST}`;

        if (!openDays.includes(dayCode)) {
                const todayFull = DAY_FULL_NAMES[dayCode] || dayCode;
                scheduleOpen = false;
                scheduleReason = "day";
                slotKey = `day:${dateIST}`;
                scheduleMessage =
                        openDays.length === 0
                                ? baseClosedMsg
                                : `We are closed on ${todayFull}. Open days: ${openDaysText}.`;
        } else {
                const openMins = toMinutes(openStr, 10 * 60);
                const closeMins = toMinutes(closeStr, 23 * 60);
                const withinHours = openMins === closeMins ? true : isWithinWindow(nowMins, openMins, closeMins);

                if (!withinHours) {
                        const phase = openMins < closeMins ? (nowMins < openMins ? "pre" : "post") : "off";
                        scheduleOpen = false;
                        scheduleReason = "hours";
                        slotKey = `hours:${dateIST}:${phase}`;
                        scheduleMessage = hoursText
                                ? `${baseClosedMsg} Operating hours: ${hoursText}.`
                                : baseClosedMsg;
                } else {
                        for (const brk of breaks) {
                                if (!brk.isActive || !TIME_RE.test(brk.startTime) || !TIME_RE.test(brk.endTime)) continue;
                                const bStart = toMinutes(brk.startTime);
                                const bEnd = toMinutes(brk.endTime);
                                if (bStart === bEnd) continue;
                                if (isWithinWindow(nowMins, bStart, bEnd)) {
                                        const brkLabel = brk.label || "Break";
                                        const brkRange = `${formatTime12h(brk.startTime)} – ${formatTime12h(brk.endTime)}`;
                                        scheduleOpen = false;
                                        scheduleReason = "break";
                                        activeBreak = {
                                                label: brkLabel,
                                                startTime: brk.startTime,
                                                endTime: brk.endTime,
                                                timeRangeText: brkRange
                                        };
                                        scheduleHoursText = brkRange;
                                        slotKey = `break:${dateIST}:${brk.startTime}-${brk.endTime}`;
                                        scheduleMessage = `We are currently on ${brkLabel} (${brkRange}). Ordering resumes at ${formatTime12h(brk.endTime)}.`;
                                        break;
                                }
                        }
                }
        }

        // 2. Apply manual override ONLY if it matches the current schedule slot
        const override = s.manualOverride && typeof s.manualOverride === "object" ? s.manualOverride : {};
        const hasValidOverride =
                override.slotKey &&
                override.slotKey === slotKey &&
                (override.mode === "open" || override.mode === "closed");

        if (hasValidOverride) {
                if (override.mode === "closed" && scheduleOpen) {
                        return {
                                isOpen: false,
                                reason: "manual",
                                isOverridden: true,
                                scheduleOpen: true,
                                scheduleReason: "open",
                                slotKey,
                                today: dayCode,
                                openDays,
                                openDaysText,
                                breaks,
                                openingTime: openStr,
                                closingTime: closeStr,
                                hoursText,
                                message: baseClosedMsg
                        };
                }
                if (override.mode === "open" && !scheduleOpen) {
                        return {
                                isOpen: true,
                                reason: "override_open",
                                isOverridden: true,
                                scheduleOpen: false,
                                scheduleReason,
                                slotKey,
                                today: dayCode,
                                openDays,
                                openDaysText,
                                breaks,
                                activeBreak,
                                openingTime: openStr,
                                closingTime: closeStr,
                                hoursText,
                                message: ""
                        };
                }
        }

        return {
                isOpen: scheduleOpen,
                reason: scheduleReason,
                isOverridden: false,
                scheduleOpen,
                scheduleReason,
                slotKey,
                today: dayCode,
                openDays,
                openDaysText,
                breaks,
                ...(activeBreak ? { activeBreak } : {}),
                openingTime: openStr,
                closingTime: closeStr,
                hoursText: scheduleHoursText,
                message: scheduleMessage
        };
};

export const getCurrentSettings = async () => {
        if (settingsCache.data && Date.now() < settingsCache.expiresAt) {
                return settingsCache.data;
        }

        const { objModel } = MainDB.createmodel(COLLECTION, new _SettingsModel());
        let doc = await objModel.findOne({ key: SETTINGS_KEY }).lean();

        if (!doc) {
                doc = await objModel.findOneAndUpdate(
                        { key: SETTINGS_KEY },
                        { $setOnInsert: DEFAULT_SETTINGS },
                        { upsert: true, new: true, setDefaultsOnInsert: true }
                ).lean();
        }

        const merged = { ...DEFAULT_SETTINGS, ...doc };
        settingsCache = { data: merged, expiresAt: Date.now() + CACHE_TTL_MS };
        return merged;
};

class Settings {
        async GetSettings(req, res, next) {
                try {
                        const merged = await getCurrentSettings();
                        const cafeStatus = evaluateCafeStatus(merged);

                        req.ResponseBody = {
                                status: 200,
                                message: "Settings fetched successfully.",
                                data: {
                                        ...merged,
                                        isShopOpen: cafeStatus.isOpen,
                                        cafeStatus
                                }
                        };
                        return next();
                } catch (err) {
                        console.error("GetSettings Error:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode["500"]
                        };
                        return next();
                }
        }

        async UpdateSettings(req, res, next) {
                try {
                        const body = req.body || {};
                        const updateFields = {};

                        for (const field of STRING_FIELDS) {
                                if (body[field] !== undefined && body[field] !== null) {
                                        updateFields[field] = String(body[field]).trim();
                                }
                        }

                        for (const field of BOOLEAN_FIELDS) {
                                if (body[field] !== undefined) {
                                        updateFields[field] = Boolean(body[field]);
                                }
                        }

                        for (const field of PERCENT_FIELDS) {
                                if (body[field] !== undefined && body[field] !== "") {
                                        const num = Number(body[field]);
                                        if (Number.isNaN(num) || num < 0 || num > 100) {
                                                req.ResponseBody = {
                                                        status: 400,
                                                        message: `${field} must be between 0 and 100.`
                                                };
                                                return next();
                                        }
                                        updateFields[field] = num;
                                }
                        }

                        if (body.maxTipAmount !== undefined && body.maxTipAmount !== "") {
                                const maxTip = Number(body.maxTipAmount);
                                if (Number.isNaN(maxTip) || maxTip < 0 || maxTip > 100000) {
                                        req.ResponseBody = {
                                                status: 400,
                                                message: "Max tip amount must be between 0 and 100000."
                                        };
                                        return next();
                                }
                                updateFields.maxTipAmount = Math.round(maxTip);
                        }

                        if (body.openingTime !== undefined && !TIME_RE.test(String(body.openingTime).trim())) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Invalid opening time format. Use HH:MM (24-hour)."
                                };
                                return next();
                        }

                        if (body.closingTime !== undefined && !TIME_RE.test(String(body.closingTime).trim())) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Invalid closing time format. Use HH:MM (24-hour)."
                                };
                                return next();
                        }

                        if (body.openDays !== undefined) {
                                if (!Array.isArray(body.openDays)) {
                                        req.ResponseBody = {
                                                status: 400,
                                                message: "Open days must be an array."
                                        };
                                        return next();
                                }
                                const invalidDay = body.openDays.find(
                                        (d) => !VALID_DAYS.includes(String(d || "").trim())
                                );
                                if (invalidDay !== undefined) {
                                        req.ResponseBody = {
                                                status: 400,
                                                message: `Invalid day "${invalidDay}". Allowed: ${VALID_DAYS.join(", ")}.`
                                        };
                                        return next();
                                }
                                updateFields.openDays = normalizeOpenDays(body.openDays);
                        }

                        if (body.breaks !== undefined) {
                                if (!Array.isArray(body.breaks)) {
                                        req.ResponseBody = {
                                                status: 400,
                                                message: "Breaks must be an array."
                                        };
                                        return next();
                                }
                                const sanitizedBreaks = [];
                                for (let i = 0; i < body.breaks.length; i++) {
                                        const item = body.breaks[i];
                                        if (!item || typeof item !== "object") {
                                                req.ResponseBody = {
                                                        status: 400,
                                                        message: `Break #${i + 1} is invalid.`
                                                };
                                                return next();
                                        }
                                        const label = String(item.label || "").trim();
                                        const startTime = String(item.startTime || "").trim();
                                        const endTime = String(item.endTime || "").trim();
                                        if (!label) {
                                                req.ResponseBody = {
                                                        status: 400,
                                                        message: `Please enter a name for Break #${i + 1} (e.g. Tea Break, Lunch Break).`
                                                };
                                                return next();
                                        }
                                        if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
                                                req.ResponseBody = {
                                                        status: 400,
                                                        message: `Invalid time range for "${label}".`
                                                };
                                                return next();
                                        }
                                        if (startTime === endTime) {
                                                req.ResponseBody = {
                                                        status: 400,
                                                        message: `"${label}" start time and end time cannot be the same.`
                                                };
                                                return next();
                                        }
                                        sanitizedBreaks.push({
                                                label,
                                                startTime,
                                                endTime,
                                                isActive: item.isActive !== false
                                        });
                                }
                                updateFields.breaks = sanitizedBreaks;
                        }

                        if (updateFields.upiId && !updateFields.upiId.includes("@")) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Please enter a valid UPI ID (e.g. name@bank)."
                                };
                                return next();
                        }

                        if (updateFields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updateFields.email)) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Please enter a valid email address."
                                };
                                return next();
                        }

                        updateFields.recordinfo = {
                                updateuid: req.headers.uid || "",
                                updateby: req.headers.username || "",
                                updatedate: Methods.getdatetimeisostr(),
                                timestamp: Methods.GetTimestamp(),
                                isactive: 1
                        };

                        const { objModel } = MainDB.createmodel(COLLECTION, new _SettingsModel());
                        const updated = await objModel.findOneAndUpdate(
                                { key: SETTINGS_KEY },
                                {
                                        $set: updateFields,
                                        $setOnInsert: { key: SETTINGS_KEY }
                                },
                                { upsert: true, new: true, setDefaultsOnInsert: true }
                        ).lean();

                        const merged = { ...DEFAULT_SETTINGS, ...updated };
                        settingsCache = { data: merged, expiresAt: Date.now() + CACHE_TTL_MS };
                        const cafeStatus = evaluateCafeStatus(merged);

                        req.ResponseBody = {
                                status: 200,
                                message: "Settings updated successfully.",
                                data: {
                                        ...merged,
                                        isShopOpen: cafeStatus.isOpen,
                                        cafeStatus
                                }
                        };
                        return next();
                } catch (err) {
                        console.error("UpdateSettings Error:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode["500"]
                        };
                        return next();
                }
        }

        async ToggleShopStatus(req, res, next) {
                try {
                        const uid = req.headers.uid;
                        const { isOwner, employee } = await checkIsOwnerOrSuperAdmin(uid);

                        const { objModel } = MainDB.createmodel(COLLECTION, new _SettingsModel());
                        let doc = await objModel.findOne({ key: SETTINGS_KEY }).lean();
                        const current = { ...DEFAULT_SETTINGS, ...(doc || {}) };
                        const currentStatus = evaluateCafeStatus(current);

                        // Outside working hours (or closed day / active break): ONLY Owner / Super Admin can change it
                        if (!currentStatus.scheduleOpen && !isOwner) {
                                req.ResponseBody = {
                                        status: 403,
                                        message: "Only the Owner can change Shop Open status outside working hours."
                                };
                                return next();
                        }

                        const nextOpen =
                                typeof req.body?.isOpen === "boolean"
                                        ? req.body.isOpen
                                        : !currentStatus.isOpen;

                        const newOverride =
                                nextOpen === currentStatus.scheduleOpen
                                        ? {
                                                  mode: null,
                                                  slotKey: null,
                                                  setAt: null,
                                                  setBy: ""
                                          }
                                        : {
                                                  mode: nextOpen ? "open" : "closed",
                                                  slotKey: currentStatus.slotKey,
                                                  setAt: Methods.getdatetimeisostr(),
                                                  setBy: employee?.name || req.headers.username || ""
                                          };

                        const updated = await objModel.findOneAndUpdate(
                                { key: SETTINGS_KEY },
                                {
                                        $set: {
                                                isShopOpen: nextOpen,
                                                manualOverride: newOverride,
                                                recordinfo: {
                                                        updateuid: uid || "",
                                                        updateby: employee?.name || req.headers.username || "",
                                                        updatedate: Methods.getdatetimeisostr(),
                                                        timestamp: Methods.GetTimestamp(),
                                                        isactive: 1
                                                }
                                        },
                                        $setOnInsert: { key: SETTINGS_KEY }
                                },
                                { upsert: true, new: true, setDefaultsOnInsert: true }
                        ).lean();

                        const merged = { ...DEFAULT_SETTINGS, ...updated };
                        settingsCache = { data: merged, expiresAt: Date.now() + CACHE_TTL_MS };
                        const cafeStatus = evaluateCafeStatus(merged);

                        req.ResponseBody = {
                                status: 200,
                                message: cafeStatus.isOpen
                                        ? cafeStatus.isOverridden
                                                ? "Cafe opened manually by Owner."
                                                : "Cafe is now Open."
                                        : "Cafe is now Closed.",
                                data: {
                                        ...merged,
                                        isShopOpen: cafeStatus.isOpen,
                                        cafeStatus
                                }
                        };
                        return next();
                } catch (err) {
                        console.error("ToggleShopStatus Error:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode["500"]
                        };
                        return next();
                }
        }
}

export default Settings;
