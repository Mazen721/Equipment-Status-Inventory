// Canonical domain enums — the single source of truth mirrored by the
// Mongoose models (server) and the UI (client). Values and Arabic labels are
// fixed by data-model.md §1 and DESIGN.md Section 9; never invent new values
// in a consumer instead of extending this file.

export const USER_ROLES = ['admin', 'inspector', 'executive'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_ROLE_LABELS_AR: Record<UserRole, string> = {
  admin: 'مدير النظام / مدير المشروع والتحول الرقمي',
  inspector: 'مهندس الفحص والاستلام الميداني',
  executive: 'القيادة الجامعية / رئيس الجامعة',
};

export const INSPECTION_STATUSES = ['passed', 'blocked', 'not_testable', 'pending'] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

// Doctor-requested point status dimensions (2026-12-10): in production data
// these three lived flattened inside the point description («حالة الاستلام: …
// | الجاهزية: … | حالة التشغيل: …»); they are now first-class fields with
// exactly the value lists from the doctor's sheet.
export const POINT_HANDOVER_STATUSES = [
  'not_received',
  'preliminary_received',
  'final_received',
] as const;
export type PointHandoverStatus = (typeof POINT_HANDOVER_STATUSES)[number];

export const POINT_HANDOVER_STATUS_LABELS_AR: Record<PointHandoverStatus, string> = {
  not_received: 'لم يتم الاستلام',
  preliminary_received: 'استلام مبدئي',
  final_received: 'استلام نهائي',
};

export const POINT_READINESS_STATUSES = ['ready', 'partially_ready', 'not_ready'] as const;
export type PointReadinessStatus = (typeof POINT_READINESS_STATUSES)[number];

export const POINT_READINESS_STATUS_LABELS_AR: Record<PointReadinessStatus, string> = {
  ready: 'جاهز',
  partially_ready: 'جاهز جزئياً',
  not_ready: 'غير جاهز',
};

export const POINT_OPERATION_STATUSES = [
  'operating_efficiently',
  'partially_operating',
  'not_operating',
] as const;
export type PointOperationStatus = (typeof POINT_OPERATION_STATUSES)[number];

export const POINT_OPERATION_STATUS_LABELS_AR: Record<PointOperationStatus, string> = {
  operating_efficiently: 'يعمل بكفاءة',
  partially_operating: 'يعمل جزئياً',
  not_operating: 'لا يعمل',
};

export const OBSTACLE_STATUSES = [
  'open',
  'conflict_review',
  'in_progress',
  'awaiting_retest',
  'closed',
] as const;
export type ObstacleStatus = (typeof OBSTACLE_STATUSES)[number];

export const OBSTACLE_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type ObstacleSeverity = (typeof OBSTACLE_SEVERITIES)[number];

export const EQUIPMENT_STATUSES = [
  'not_delivered',
  'delivered_not_installed',
  'delivered_not_approved',
  'partially_operating',
  'operating',
] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const READINESS_RESPONSES = ['yes', 'partially', 'no', 'na', 'unanswered'] as const;
export type ReadinessResponse = (typeof READINESS_RESPONSES)[number];

export const FLOOR_LEVELS = [
  'basement',
  'ground',
  'first',
  'second',
  'third',
  'fourth',
  'roof',
] as const;
export type FloorLevel = (typeof FLOOR_LEVELS)[number];

export const FLOOR_LEVEL_LABELS_AR: Record<FloorLevel, string> = {
  basement: 'البدروم',
  ground: 'الأرضي',
  first: 'الأول',
  second: 'الثاني',
  third: 'الثالث',
  fourth: 'الرابع',
  roof: 'السطح',
};

export const FLOOR_LEVEL_SORT_ORDER: Record<FloorLevel, number> = {
  basement: -1,
  ground: 0,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  roof: 99,
};

export const SPACE_TYPES = [
  'classroom',
  'lecture_hall',
  'lab',
  'computer_lab',
  'simulation_lab',
  'clinic',
  'xray_room',
  'sterilization_room',
  'sterilization_lab',
  'virtual_pharmacy',
  'control_room',
  'meeting_room',
  'office',
  'library',
  'data_center_room',
  'noc_soc_room',
  'mdf_idf_room',
] as const;
export type SpaceType = (typeof SPACE_TYPES)[number];

export const SPACE_TYPE_LABELS_AR: Record<SpaceType, string> = {
  classroom: 'قاعة دراسية',
  lecture_hall: 'مدرج',
  lab: 'معمل',
  computer_lab: 'معمل حاسب',
  simulation_lab: 'معمل محاكاة',
  clinic: 'عيادة',
  xray_room: 'غرفة أشعة',
  sterilization_room: 'غرفة تعقيم',
  sterilization_lab: 'معمل تعقيم',
  virtual_pharmacy: 'صيدلية افتراضية',
  control_room: 'كنترول',
  meeting_room: 'قاعة اجتماعات',
  office: 'مكتب',
  library: 'مكتبة',
  data_center_room: 'غرفة Data Center',
  noc_soc_room: 'غرفة NOC/SOC',
  mdf_idf_room: 'غرفة توزيع MDF/IDF',
};

export const ROOM_ATTRIBUTE_STATES = [
  'operating',
  'installed_inactive',
  'manual_only',
  'not_installed',
  'unknown',
] as const;
export type RoomAttributeState = (typeof ROOM_ATTRIBUTE_STATES)[number];

export const ROOM_ATTRIBUTE_KEYS = [
  'interactiveScreen',
  'projector',
  'camera',
  'soundSystem',
  'motorizedCurtains',
  'automatedAttendance',
  'electronicDoors',
  'lecturerLabComputers',
  'rackUnit',
  'tvDisplay',
  'wifi',
  'smartBoard',
  'centralControlPlatform',
  'liveStreaming',
  'wiredWirelessCharger',
  'lectureCapture',
  'barcodeReader',
  'studentInteractivePlatform',
  'cloudDigitalWhiteboard',
  'energyManagement',
  'camera360',
  'additionalNotes',
] as const;
export type RoomAttributeKey = (typeof ROOM_ATTRIBUTE_KEYS)[number];

export const MOHESR_EQUIPMENT_CATEGORIES = [
  'dc_civil_electro',
  'passive_infrastructure',
  'active_equipment',
  'it_devices',
  'av_security',
  'licenses_certificates',
  'dc_preparation',
  'other',
] as const;
export type MohesrEquipmentCategory = (typeof MOHESR_EQUIPMENT_CATEGORIES)[number];

export const MOHESR_EQUIPMENT_CATEGORY_LABELS_EN: Record<MohesrEquipmentCategory, string> = {
  dc_civil_electro: 'Data Center civil/electromechanical',
  passive_infrastructure: 'Passive Infrastructure',
  active_equipment: 'Active Equipment',
  it_devices: 'IT Devices',
  av_security: 'AV & Security',
  licenses_certificates: 'Licenses / Certificates',
  dc_preparation: 'DC Preparation (AC/Power/Fire)',
  other: 'Other',
};

export const MOHESR_EQUIPMENT_CATEGORY_LABELS_AR: Record<MohesrEquipmentCategory, string> = {
  dc_civil_electro: 'مركز البيانات — أعمال مدنية وكهروميكانيكية',
  passive_infrastructure: 'البنية التحتية السلبية',
  active_equipment: 'المعدات النشطة',
  it_devices: 'أجهزة تقنية المعلومات',
  av_security: 'الصوتيات والمرئيات وأنظمة الأمن',
  licenses_certificates: 'التراخيص والشهادات',
  dc_preparation: 'تجهيز مركز البيانات (تكييف / طاقة / حريق)',
  other: 'أخرى',
};

export const SYSTEM_DOMAIN_GROUPS = [
  'low_current',
  'ict_infrastructure',
  'digital_systems_licenses',
] as const;
export type SystemDomainGroup = (typeof SYSTEM_DOMAIN_GROUPS)[number];

export const SYSTEM_DOMAIN_GROUP_LABELS_AR: Record<SystemDomainGroup, string> = {
  low_current: 'أنظمة التيار الخفيف',
  ict_infrastructure: 'البنية التحتية لتقنية المعلومات والاتصالات',
  digital_systems_licenses: 'الأنظمة الرقمية الأساسية والتراخيص',
};

export const READINESS_SUB_TABLE_CODES = [
  '1.A',
  '1.B',
  '1.C',
  '2.A',
  '2.A2',
  '2.B',
  '2.B1',
  '2.B2',
  '2.C_D',
  '3.A',
  '3.B',
  '4.A',
  '4.B',
  '4.C',
  '4.D',
  '5.A',
  '5.B',
  '6.A',
  '6.LEG',
  '6.B',
] as const;
export type ReadinessSubTableCode = (typeof READINESS_SUB_TABLE_CODES)[number];

// Exact 1..20 bijection fixed by data-model.md §2.10 (2.C and 2.D of the
// source document are merged into the single storage code '2.C_D' at index 9).
export const READINESS_SUB_TABLE_INDEX: Record<ReadinessSubTableCode, number> = {
  '1.A': 1,
  '1.B': 2,
  '1.C': 3,
  '2.A': 4,
  '2.A2': 5,
  '2.B': 6,
  '2.B1': 7,
  '2.B2': 8,
  '2.C_D': 9,
  '3.A': 10,
  '3.B': 11,
  '4.A': 12,
  '4.B': 13,
  '4.C': 14,
  '4.D': 15,
  '5.A': 16,
  '5.B': 17,
  '6.A': 18,
  '6.LEG': 19,
  '6.B': 20,
};

export const READINESS_LIVE_METRIC_KEYS = [
  'campus_buildings_count',
  'smart_classrooms_count',
  'interactive_screens_count',
  'lab_pcs_count',
  'printers_copiers_scanners',
  'access_switches_count',
  'core_switches_count',
  'wifi_aps_count',
  'physical_servers_count',
  'ip_cameras_count',
  'servers_warranty_pct',
] as const;
export type ReadinessLiveMetricKey = (typeof READINESS_LIVE_METRIC_KEYS)[number];

export const READINESS_LIVE_METRIC_LABELS_AR: Record<ReadinessLiveMetricKey, string> = {
  campus_buildings_count: 'عدد مباني الحرم الجامعي',
  smart_classrooms_count: 'عدد القاعات الذكية',
  interactive_screens_count: 'عدد الشاشات التفاعلية',
  lab_pcs_count: 'عدد أجهزة معامل الحاسب',
  printers_copiers_scanners: 'عدد الطابعات والناسخات والماسحات',
  access_switches_count: 'عدد محولات الوصول',
  core_switches_count: 'عدد المحولات الرئيسية',
  wifi_aps_count: 'عدد نقاط الوصول اللاسلكية',
  physical_servers_count: 'عدد الخوادم الفعلية',
  ip_cameras_count: 'عدد كاميرات المراقبة الشبكية',
  servers_warranty_pct: 'نسبة الخوادم ذات الضمان الساري',
};
