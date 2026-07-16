export const APP_CONFIG = {
  slug: "shiftstuff",
  schemaVersion: 2,
  name: "ShiftStuff",
  description: "Scheduling, timekeeping, leave, availability, swaps, and payroll-ready labor records you own.",
  port: 4222,
  dataEnv: "SHIFTSTUFF_DATA",
  dataFile: "shiftstuff.json",
  primaryCollection: "shifts",
  primaryLabel: "Shift",
  displayDateField: "startAt",
  theme: { accent: "#2563eb", accentDark: "#172554", highlight: "#f59e0b", danger: "#dc2626" },
  workspaceFields: [
    { name: "organizationName", label: "Organization", type: "text", required: true },
    { name: "locations", label: "Locations", type: "tags", required: true },
    { name: "weekStartsOn", label: "Week starts on", type: "select", options: ["Monday", "Sunday"], required: true },
    { name: "timezone", label: "Timezone", type: "text", required: true },
    { name: "overtimeThreshold", label: "Weekly overtime threshold", type: "number", min: 1, max: 168, required: true },
    { name: "overtimeMultiplier", label: "Overtime multiplier", type: "number", min: 1, max: 5, required: true },
    { name: "approvalPolicy", label: "Approval policy", type: "textarea", required: true }
  ],
  collections: [
    {
      key: "employees", label: "Employees", navLabel: "Employees", singular: "Employee", prefix: "emp",
      description: "People, roles, locations, pay rates, managers, employment dates, and contact details.",
      displayField: "name", defaultSort: "name:asc", filters: ["status", "location", "role"],
      fields: [
        { name: "name", label: "Employee", type: "text", required: true },
        { name: "email", label: "Email", type: "email", required: true },
        { name: "phone", label: "Phone", type: "text", required: true },
        { name: "role", label: "Role", type: "select", options: ["Manager", "Shift lead", "Server", "Cook", "Cashier", "Stock associate"], required: true },
        { name: "location", label: "Location", type: "workspaceOption", workspaceField: "locations", required: true },
        { name: "manager", label: "Manager", type: "text", required: true },
        { name: "hourlyRate", label: "Hourly rate", type: "number", min: 0, max: 1000, required: true, format: "currency" },
        { name: "status", label: "Status", type: "select", options: ["Active", "On leave", "Inactive"], required: true },
        { name: "startDate", label: "Start date", type: "date", required: true },
        { name: "endDate", label: "End date", type: "date" }
      ]
    },
    {
      key: "shifts", label: "Schedule", navLabel: "Schedule", singular: "Shift", prefix: "shf",
      description: "Assigned and open shifts with publication state, coverage, breaks, hours, and labor cost.",
      displayField: "title", defaultSort: "startAt:asc", filters: ["status", "location", "isOpen", "employeeId"],
      fields: [
        { name: "title", label: "Shift", type: "text", required: true },
        { name: "location", label: "Location", type: "workspaceOption", workspaceField: "locations", required: true },
        { name: "requiredRole", label: "Required role", type: "select", options: ["Manager", "Shift lead", "Server", "Cook", "Cashier", "Stock associate"], required: true },
        { name: "employeeId", label: "Assignee", type: "relation", collection: "employees" },
        { name: "isOpen", label: "Open shift", type: "boolean", required: true },
        { name: "status", label: "Status", type: "select", options: ["Draft", "Published", "Completed", "Cancelled"], required: true, default: "Draft", workflowOnly: true },
        { name: "startAt", label: "Starts", type: "datetime", required: true },
        { name: "endAt", label: "Ends", type: "datetime", required: true },
        { name: "breakMinutes", label: "Unpaid break minutes", type: "number", min: 0, max: 1440, required: true },
        { name: "estimatedHours", label: "Estimated hours", type: "number", computed: true },
        { name: "estimatedCost", label: "Estimated labor cost", type: "number", computed: true, format: "currency" },
        { name: "notes", label: "Notes", type: "textarea" }
      ]
    },
    {
      key: "timeEntries", label: "Timesheets", navLabel: "Timesheets", singular: "Time entry", prefix: "tim",
      description: "Clock and manual work records with weekly regular/overtime allocation and gross pay.",
      displayField: "workDate", defaultSort: "workDate:desc", filters: ["status", "employeeId", "location", "payPeriod", "exception"],
      fields: [
        { name: "employeeId", label: "Employee", type: "relation", collection: "employees", required: true },
        { name: "shiftId", label: "Shift", type: "relation", collection: "shifts" },
        { name: "workDate", label: "Work date", type: "date", required: true },
        { name: "location", label: "Location", type: "text", computed: true },
        { name: "payPeriod", label: "Pay period week", type: "date", computed: true },
        { name: "clockIn", label: "Clock in", type: "datetime" },
        { name: "clockOut", label: "Clock out", type: "datetime" },
        { name: "breakMinutes", label: "Break minutes", type: "number", min: 0, max: 1440, required: true },
        { name: "regularHours", label: "Regular hours", type: "number", computed: true },
        { name: "overtimeHours", label: "Overtime hours", type: "number", computed: true },
        { name: "grossPay", label: "Gross pay", type: "number", computed: true, format: "currency" },
        { name: "hourlyRateSnapshot", label: "Approved hourly rate", type: "number", computed: true, format: "currency" },
        { name: "overtimeThresholdSnapshot", label: "Approved overtime threshold", type: "number", computed: true },
        { name: "overtimeMultiplierSnapshot", label: "Approved overtime multiplier", type: "number", computed: true },
        { name: "calculationFrozenAt", label: "Payroll calculation frozen", type: "datetime", computed: true },
        { name: "status", label: "Status", type: "select", options: ["Draft", "Clocked in", "Submitted", "Approved", "Locked", "Rejected"], required: true, default: "Draft", workflowOnly: true },
        { name: "exception", label: "Attendance exception", type: "text" },
        { name: "notes", label: "Notes", type: "textarea" }
      ]
    },
    {
      key: "timeOffRequests", label: "Time Off", navLabel: "Time off", singular: "Time-off request", prefix: "pto",
      description: "Leave requests with dates, hours, approval decisions, approvers, and durable decision notes.",
      displayField: "reason", defaultSort: "startDate:asc", filters: ["status", "leaveType", "employeeId"],
      fields: [
        { name: "employeeId", label: "Employee", type: "relation", collection: "employees", required: true },
        { name: "leaveType", label: "Leave type", type: "select", options: ["Vacation", "Sick", "Personal", "Unpaid", "Bereavement"], required: true },
        { name: "startDate", label: "Start date", type: "date", required: true },
        { name: "endDate", label: "End date", type: "date", required: true },
        { name: "hours", label: "Hours", type: "number", min: 0.25, max: 1000, required: true },
        { name: "status", label: "Status", type: "select", options: ["Pending", "Approved", "Denied", "Cancelled"], required: true, default: "Pending", workflowOnly: true },
        { name: "approver", label: "Approver", type: "text" },
        { name: "reason", label: "Reason", type: "textarea", required: true },
        { name: "decisionNote", label: "Decision note", type: "textarea" },
        { name: "decidedDate", label: "Decided date", type: "date", computed: true }
      ]
    },
    {
      key: "availability", label: "Availability", navLabel: "Availability", singular: "Availability record", prefix: "avl",
      description: "Recurring weekday and dated availability windows with effective periods.",
      displayField: "weekday", defaultSort: "weekday:asc", filters: ["availabilityType", "weekday", "employeeId"],
      fields: [
        { name: "employeeId", label: "Employee", type: "relation", collection: "employees", required: true },
        { name: "weekday", label: "Weekday", type: "select", options: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], required: true },
        { name: "specificDate", label: "Specific date", type: "date" },
        { name: "startTime", label: "Start time", type: "time", required: true },
        { name: "endTime", label: "End time", type: "time", required: true },
        { name: "availabilityType", label: "Availability type", type: "select", options: ["Available", "Preferred", "Unavailable"], required: true },
        { name: "effectiveStart", label: "Effective start", type: "date", required: true },
        { name: "effectiveEnd", label: "Effective end", type: "date" },
        { name: "notes", label: "Notes", type: "textarea" }
      ]
    },
    {
      key: "swapRequests", label: "Shift Swaps", navLabel: "Shift swaps", singular: "Swap request", prefix: "swp",
      description: "Shift offers and transfer decisions with participants, manager review, and decision history.",
      displayField: "reason", defaultSort: "createdAt:desc", filters: ["status", "offeredById", "requestedEmployeeId"],
      fields: [
        { name: "shiftId", label: "Shift", type: "relation", collection: "shifts", required: true },
        { name: "offeredById", label: "Offered by", type: "relation", collection: "employees", required: true },
        { name: "requestedEmployeeId", label: "Requested employee", type: "relation", collection: "employees" },
        { name: "status", label: "Status", type: "select", options: ["Pending", "Approved", "Denied", "Cancelled"], required: true, default: "Pending", workflowOnly: true },
        { name: "reason", label: "Reason", type: "textarea", required: true },
        { name: "manager", label: "Manager", type: "text" },
        { name: "decisionNote", label: "Decision note", type: "textarea" }
      ]
    }
  ],
  metrics: [
    { key: "publishedShifts", label: "Published shifts", helper: "Visible schedule", format: "number" },
    { key: "openShifts", label: "Open shifts", helper: "Need an assignee", format: "number" },
    { key: "scheduledHours", label: "Scheduled hours", helper: "Published + completed", format: "hours" },
    { key: "estimatedLaborCost", label: "Estimated labor", helper: "Assigned schedule", format: "currency" },
    { key: "overtimeRisk", label: "Overtime risk", helper: "Employee-weeks above threshold", format: "number" },
    { key: "pendingLeave", label: "Pending leave", helper: "Awaiting decision", format: "number" },
    { key: "attendanceExceptions", label: "Attendance exceptions", helper: "Needs review", format: "number" }
  ],
  actions: [
    { key: "publish-shift", label: "Publish shift", collection: "shifts", fromField: "status", from: ["Draft"], type: "set", set: { status: "Published" }, activity: "published shift" },
    { key: "fill-shift", label: "Fill open shift", collection: "shifts", fromField: "status", from: ["Draft", "Published"], when: { isOpen: true }, type: "fillShift", inputFields: [{ name: "employeeId", label: "Assignee", type: "relation", collection: "employees", required: true }], activity: "filled open shift" },
    { key: "complete-shift", label: "Complete shift", collection: "shifts", fromField: "status", from: ["Published"], type: "set", set: { status: "Completed" }, requires: ["employeeId"], activity: "completed shift" },
    { key: "cancel-shift", label: "Cancel shift", collection: "shifts", fromField: "status", from: ["Draft", "Published"], type: "decide", decision: "Cancelled", inputFields: [{ name: "notes", label: "Cancellation note", type: "textarea", required: true }], activity: "cancelled shift" },
    { key: "clock-in", label: "Clock in now", collection: "timeEntries", fromField: "status", from: ["Draft"], type: "clockIn", activity: "clocked in" },
    { key: "clock-out", label: "Clock out now", collection: "timeEntries", fromField: "status", from: ["Clocked in"], type: "clockOut", activity: "clocked out" },
    { key: "submit-time", label: "Submit corrected time", collection: "timeEntries", fromField: "status", from: ["Draft", "Rejected"], type: "set", set: { status: "Submitted" }, requires: ["clockIn", "clockOut"], activity: "submitted corrected time entry" },
    { key: "approve-time", label: "Approve time", collection: "timeEntries", fromField: "status", from: ["Submitted"], type: "set", set: { status: "Approved" }, requires: ["clockIn", "clockOut"], activity: "approved time entry" },
    { key: "reject-time", label: "Reject time", collection: "timeEntries", fromField: "status", from: ["Submitted"], type: "decide", decision: "Rejected", inputFields: [{ name: "exception", label: "Correction required", type: "textarea", required: true }], activity: "rejected time entry" },
    { key: "lock-time", label: "Lock for payroll", collection: "timeEntries", fromField: "status", from: ["Approved"], type: "set", set: { status: "Locked" }, activity: "locked time entry for payroll" },
    { key: "approve-leave", label: "Approve request", collection: "timeOffRequests", fromField: "status", from: ["Pending"], type: "decide", decision: "Approved", inputFields: [{ name: "approver", label: "Approver", type: "text", required: true }, { name: "decisionNote", label: "Decision note", type: "textarea" }], activity: "approved time-off request" },
    { key: "deny-leave", label: "Deny request", collection: "timeOffRequests", fromField: "status", from: ["Pending"], type: "decide", decision: "Denied", inputFields: [{ name: "approver", label: "Approver", type: "text", required: true }, { name: "decisionNote", label: "Decision note", type: "textarea", required: true }], activity: "denied time-off request" },
    { key: "cancel-leave", label: "Cancel request", collection: "timeOffRequests", fromField: "status", from: ["Pending", "Approved"], type: "set", set: { status: "Cancelled" }, activity: "cancelled time-off request" },
    { key: "approve-swap", label: "Approve swap", collection: "swapRequests", fromField: "status", from: ["Pending"], type: "approveSwap", inputFields: [{ name: "requestedEmployeeId", label: "New assignee", type: "relation", collection: "employees", required: true }, { name: "manager", label: "Manager", type: "text", required: true }, { name: "decisionNote", label: "Decision note", type: "textarea" }], activity: "approved shift swap" },
    { key: "deny-swap", label: "Deny swap", collection: "swapRequests", fromField: "status", from: ["Pending"], type: "decide", decision: "Denied", inputFields: [{ name: "manager", label: "Manager", type: "text", required: true }, { name: "decisionNote", label: "Decision note", type: "textarea", required: true }], activity: "denied shift swap" },
    { key: "cancel-swap", label: "Cancel swap", collection: "swapRequests", fromField: "status", from: ["Pending"], type: "set", set: { status: "Cancelled" }, activity: "cancelled shift swap" }
  ],
  seeds: {
    session: { userId: "usr_morgan", userName: "Morgan Lee", role: "administrator" },
    workspace: {
      id: "workspace_shiftstuff",
      organizationName: "Northstar Hospitality",
      locations: ["Downtown", "Riverside", "Warehouse"],
      weekStartsOn: "Monday",
      timezone: "America/Detroit",
      overtimeThreshold: 40,
      overtimeMultiplier: 1.5,
      approvalPolicy: "Managers approve leave, swaps, and submitted time before payroll locks. All edits remain in activity history.",
      createdAt: "2026-01-05T14:00:00.000Z",
      updatedAt: "2026-07-15T12:00:00.000Z"
    },
    employees: [
      { id: "emp_ava", name: "Ava Brooks", email: "ava.brooks@example.test", phone: "555-0101", role: "Shift lead", location: "Downtown", manager: "Morgan Lee", hourlyRate: 24, status: "Active", startDate: "2024-03-18", endDate: "", archivedAt: null, createdAt: "2024-03-18T13:00:00.000Z", updatedAt: "2026-07-10T15:00:00.000Z" },
      { id: "emp_mateo", name: "Mateo Ruiz", email: "mateo.ruiz@example.test", phone: "555-0102", role: "Cook", location: "Downtown", manager: "Ava Brooks", hourlyRate: 21.5, status: "Active", startDate: "2025-01-13", endDate: "", archivedAt: null, createdAt: "2025-01-13T14:00:00.000Z", updatedAt: "2026-07-11T15:00:00.000Z" },
      { id: "emp_nia", name: "Nia Patel", email: "nia.patel@example.test", phone: "555-0103", role: "Server", location: "Riverside", manager: "Morgan Lee", hourlyRate: 18.25, status: "Active", startDate: "2025-08-04", endDate: "", archivedAt: null, createdAt: "2025-08-04T14:00:00.000Z", updatedAt: "2026-07-12T15:00:00.000Z" },
      { id: "emp_eli", name: "Eli Thompson", email: "eli.thompson@example.test", phone: "555-0104", role: "Cashier", location: "Riverside", manager: "Nia Patel", hourlyRate: 17.75, status: "On leave", startDate: "2025-11-10", endDate: "", archivedAt: null, createdAt: "2025-11-10T14:00:00.000Z", updatedAt: "2026-07-13T15:00:00.000Z" },
      { id: "emp_june", name: "June Park", email: "june.park@example.test", phone: "555-0105", role: "Stock associate", location: "Warehouse", manager: "Morgan Lee", hourlyRate: 19.5, status: "Active", startDate: "2026-02-02", endDate: "", archivedAt: null, createdAt: "2026-02-02T14:00:00.000Z", updatedAt: "2026-07-14T15:00:00.000Z" }
    ],
    shifts: [
      { id: "shf_breakfast", title: "Breakfast opening", location: "Downtown", requiredRole: "Shift lead", employeeId: "emp_ava", isOpen: false, status: "Published", startAt: "2026-07-16T06:00", endAt: "2026-07-16T14:30", breakMinutes: 30, estimatedHours: 8, estimatedCost: 192, notes: "Open dining room and complete cash count.", archivedAt: null, createdAt: "2026-07-10T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" },
      { id: "shf_dinner", title: "Dinner service", location: "Riverside", requiredRole: "Server", employeeId: "emp_nia", isOpen: false, status: "Published", startAt: "2026-07-16T15:30", endAt: "2026-07-16T23:30", breakMinutes: 30, estimatedHours: 7.5, estimatedCost: 136.88, notes: "Private event arrives at 18:00.", archivedAt: null, createdAt: "2026-07-10T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" },
      { id: "shf_prep", title: "Kitchen prep", location: "Downtown", requiredRole: "Cook", employeeId: "emp_mateo", isOpen: false, status: "Published", startAt: "2026-07-17T08:00", endAt: "2026-07-17T16:30", breakMinutes: 30, estimatedHours: 8, estimatedCost: 172, notes: "Receive produce delivery before prep.", archivedAt: null, createdAt: "2026-07-11T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" },
      { id: "shf_open", title: "Saturday register", location: "Riverside", requiredRole: "Cashier", employeeId: "", isOpen: true, status: "Published", startAt: "2026-07-18T10:00", endAt: "2026-07-18T18:30", breakMinutes: 30, estimatedHours: 8, estimatedCost: 0, notes: "Open shift available to qualified team members.", archivedAt: null, createdAt: "2026-07-12T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" },
      { id: "shf_inventory", title: "Cycle count", location: "Warehouse", requiredRole: "Stock associate", employeeId: "emp_june", isOpen: false, status: "Draft", startAt: "2026-07-20T07:00", endAt: "2026-07-20T15:30", breakMinutes: 30, estimatedHours: 8, estimatedCost: 156, notes: "Count cold storage zones A through D.", archivedAt: null, createdAt: "2026-07-14T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" }
    ],
    timeEntries: [
      { id: "tim_ava_mon", employeeId: "emp_ava", shiftId: "", workDate: "2026-07-06", clockIn: "2026-07-06T06:00", clockOut: "2026-07-06T16:30", breakMinutes: 30, regularHours: 10, overtimeHours: 0, grossPay: 240, hourlyRateSnapshot: 24, overtimeThresholdSnapshot: 40, overtimeMultiplierSnapshot: 1.5, calculationFrozenAt: "2026-07-07T14:00:00.000Z", status: "Locked", exception: "", notes: "Opening coverage.", archivedAt: null, createdAt: "2026-07-06T10:00:00.000Z", updatedAt: "2026-07-07T14:00:00.000Z" },
      { id: "tim_ava_tue", employeeId: "emp_ava", shiftId: "", workDate: "2026-07-07", clockIn: "2026-07-07T06:00", clockOut: "2026-07-07T16:30", breakMinutes: 30, regularHours: 10, overtimeHours: 0, grossPay: 240, hourlyRateSnapshot: 24, overtimeThresholdSnapshot: 40, overtimeMultiplierSnapshot: 1.5, calculationFrozenAt: "2026-07-08T14:00:00.000Z", status: "Locked", exception: "", notes: "Training new opener.", archivedAt: null, createdAt: "2026-07-07T10:00:00.000Z", updatedAt: "2026-07-08T14:00:00.000Z" },
      { id: "tim_ava_wed", employeeId: "emp_ava", shiftId: "", workDate: "2026-07-08", clockIn: "2026-07-08T06:00", clockOut: "2026-07-08T16:30", breakMinutes: 30, regularHours: 10, overtimeHours: 0, grossPay: 240, hourlyRateSnapshot: 24, overtimeThresholdSnapshot: 40, overtimeMultiplierSnapshot: 1.5, calculationFrozenAt: "2026-07-09T14:00:00.000Z", status: "Locked", exception: "", notes: "Standard opening.", archivedAt: null, createdAt: "2026-07-08T10:00:00.000Z", updatedAt: "2026-07-09T14:00:00.000Z" },
      { id: "tim_ava_thu", employeeId: "emp_ava", shiftId: "", workDate: "2026-07-09", clockIn: "2026-07-09T06:00", clockOut: "2026-07-09T16:30", breakMinutes: 30, regularHours: 10, overtimeHours: 0, grossPay: 240, hourlyRateSnapshot: 24, overtimeThresholdSnapshot: 40, overtimeMultiplierSnapshot: 1.5, calculationFrozenAt: "2026-07-10T14:00:00.000Z", status: "Approved", exception: "", notes: "Standard opening.", archivedAt: null, createdAt: "2026-07-09T10:00:00.000Z", updatedAt: "2026-07-10T14:00:00.000Z" },
      { id: "tim_ava_fri", employeeId: "emp_ava", shiftId: "", workDate: "2026-07-10", clockIn: "2026-07-10T06:00", clockOut: "2026-07-10T12:30", breakMinutes: 30, regularHours: 0, overtimeHours: 6, grossPay: 216, hourlyRateSnapshot: "", overtimeThresholdSnapshot: "", overtimeMultiplierSnapshot: "", calculationFrozenAt: "", status: "Submitted", exception: "Unscheduled overtime", notes: "Covered a callout.", archivedAt: null, createdAt: "2026-07-10T10:00:00.000Z", updatedAt: "2026-07-10T16:00:00.000Z" },
      { id: "tim_nia", employeeId: "emp_nia", shiftId: "", workDate: "2026-07-14", clockIn: "2026-07-14T15:27", clockOut: "2026-07-14T23:38", breakMinutes: 30, regularHours: 7.68, overtimeHours: 0, grossPay: 140.16, hourlyRateSnapshot: "", overtimeThresholdSnapshot: "", overtimeMultiplierSnapshot: "", calculationFrozenAt: "", status: "Submitted", exception: "Clocked out 8 minutes late", notes: "Guest stayed past closing.", archivedAt: null, createdAt: "2026-07-14T19:27:00.000Z", updatedAt: "2026-07-15T03:38:00.000Z" }
    ],
    timeOffRequests: [
      { id: "pto_eli", employeeId: "emp_eli", leaveType: "Sick", startDate: "2026-07-15", endDate: "2026-07-17", hours: 24, status: "Approved", approver: "Morgan Lee", reason: "Medical recovery", decisionNote: "Coverage confirmed with the Riverside team.", decidedDate: "2026-07-14", archivedAt: null, createdAt: "2026-07-13T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" },
      { id: "pto_mateo", employeeId: "emp_mateo", leaveType: "Vacation", startDate: "2026-07-27", endDate: "2026-07-31", hours: 40, status: "Pending", approver: "", reason: "Family trip", decisionNote: "", decidedDate: "", archivedAt: null, createdAt: "2026-07-14T13:00:00.000Z", updatedAt: "2026-07-14T13:00:00.000Z" }
    ],
    availability: [
      { id: "avl_nia", employeeId: "emp_nia", weekday: "Thursday", specificDate: "", startTime: "14:00", endTime: "23:59", availabilityType: "Available", effectiveStart: "2026-07-01", effectiveEnd: "2026-12-31", notes: "Evening classes end in June.", archivedAt: null, createdAt: "2026-06-20T13:00:00.000Z", updatedAt: "2026-06-20T13:00:00.000Z" },
      { id: "avl_june", employeeId: "emp_june", weekday: "Monday", specificDate: "", startTime: "06:00", endTime: "16:00", availabilityType: "Preferred", effectiveStart: "2026-07-01", effectiveEnd: "", notes: "Prefers early inventory work.", archivedAt: null, createdAt: "2026-06-22T13:00:00.000Z", updatedAt: "2026-06-22T13:00:00.000Z" }
    ],
    swapRequests: [
      { id: "swp_dinner", shiftId: "shf_dinner", offeredById: "emp_nia", requestedEmployeeId: "", status: "Pending", reason: "Class presentation moved to Thursday evening", manager: "", decisionNote: "", archivedAt: null, createdAt: "2026-07-15T12:30:00.000Z", updatedAt: "2026-07-15T12:30:00.000Z" }
    ],
    activity: [
      { id: "act_seed_1", actor: "Morgan Lee", action: "published weekly schedule", entityType: "shifts", entityId: "shf_breakfast", metadata: { title: "Breakfast opening" }, createdAt: "2026-07-14T13:00:00.000Z" },
      { id: "act_seed_2", actor: "Morgan Lee", action: "approved time-off request", entityType: "timeOffRequests", entityId: "pto_eli", metadata: { employee: "Eli Thompson" }, createdAt: "2026-07-14T14:00:00.000Z" }
    ]
  }
};
