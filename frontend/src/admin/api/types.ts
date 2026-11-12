// Kiểu dữ liệu API Admin (backend: devices/router_admin, telemetry/router_admin, mlruntime/forecast/system router_admin,
// audit/router). Thời gian là chuỗi ISO +07:00; null = không có.

export interface Page<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

export type NodeStatus = "pending" | "active" | "maintenance" | "retired";
export type GatewayStatus = "pending" | "active" | "disabled" | "retired";
export type Connectivity = "online" | "offline" | "unknown";

export interface AdminNode {
  id: number;
  station_code: string;
  device_code: string;
  lora_network_id: number;
  lora_addr: number;
  name: string;
  district: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  environment: "outdoor" | "roadside" | "indoor" | "other";
  status: NodeStatus;
  registered_via: string;
  is_public: boolean;
  forecast_enabled: boolean;
  is_simulated: boolean;
  power_source: "battery" | "external" | "unknown";
  expected_interval_s: number | null;
  interval_locked: boolean;
  observed_interval_s: number | null;
  effective_interval_s: number | null;
  offline_after_s: number | null;
  connectivity: Connectivity;
  last_seen_at: string | null;
  last_heard_at: string | null;
  last_measurement_at: string | null;
  battery_pct: number | null;
  lost_packets_24h: number | null;
  last_gateway_id: string | null;
  home_gateway_id: string | null;
  approved_at: string | null;
  first_data_at: string | null;
  retired_at: string | null;
}

export interface Sensor {
  sensor: "pms7003" | "aht10" | "ccs811";
  enabled: boolean;
  health: string;
  last_ok_at: string | null;
  last_error_at: string | null;
  error_streak: number;
  note: string | null;
}

export interface NodeDetail extends AdminNode {
  sensors: Sensor[];
  gateways: { gateway_id: string; first_seen_at: string | null; last_seen_at: string | null; packet_count: number }[];
}

export interface AdminGateway {
  id: string;
  lora_network_id: number;
  name: string;
  location_desc: string | null;
  latitude: number | null;
  longitude: number | null;
  status: GatewayStatus;
  registered_via: string;
  connectivity: Connectivity;
  sends_msg_id: boolean | null;
  last_seen_at: string | null;
  last_heartbeat_at: string | null;
  last_telemetry_at: string | null;
  telemetry_rejected_since: string | null;
  last_ip: string | null;
  approved_at: string | null;
  first_data_at: string | null;
  retired_at: string | null;
  key: GatewayKey;
}

/** Trạng thái khóa riêng của Gateway (backend không bao giờ trả khóa hay mã nhận khóa). */
export interface GatewayKey {
  version: number;
  has_claim: boolean;
  claim_window_until: string | null;
  claimed_at: string | null;
  claimed_ip: string | null;
  delivered_at: string | null;
  confirmed_at: string | null;
  counter: number;
  master_ready: boolean;
}

export interface GatewayNode {
  node_id: number;
  station_code: string;
  device_code: string;
  name: string;
  status: NodeStatus;
  first_seen_at: string | null;
  last_seen_at: string | null;
  packet_count: number;
}

export interface Pending {
  gateways: {
    id: string;
    name: string;
    location_desc: string | null;
    registered_via: string;
    created_at: string | null;
    first_data_at: string | null;
    last_seen_at: string | null;
    last_ip: string | null;
    sends_msg_id: boolean | null;
    records: number;
    sample_payload: unknown;
  }[];
  nodes: {
    id: number;
    station_code: string;
    device_code: string;
    name: string;
    registered_via: string;
    home_gateway_id: string | null;
    last_gateway_id: string | null;
    first_data_at: string | null;
    last_heard_at: string | null;
    records: number;
    last_measured_at: string | null;
  }[];
}

export interface Reading {
  id: number;
  measured_at: string;
  received_at: string;
  trusted_at: string | null;
  superseded_at: string | null;
  time_source: string;
  max_age_s: number | null;
  gateway_id: string;
  batch_id: number | null;
  msg_id: number | null;
  pm25: number | null;
  pm10: number | null;
  co2: number | null;
  tvoc: number | null;
  temperature: number | null;
  humidity: number | null;
  battery: number | null;
  aqi_instant: number | null;
  qc_flags: number;
  qc: string[];
}

export interface Batch {
  id: number;
  received_at: string;
  kind: "telemetry" | "heartbeat" | "provision";
  gateway_id: string | null;
  remote_ip: string | null;
  http_status: number;
  item_count: number;
  accepted: number;
  duplicates: number;
  superseded: number;
  heartbeats: number;
  rejected: number;
  has_msg_id: boolean | null;
  stale_suspected: boolean;
  stale_reason: string | null;
  possible_age_s: number | null;
  error: string | null;
  processing_ms: number | null;
  attempts: number;
}

export interface BatchDetail extends Batch {
  payload: unknown;
  measurements: Reading[];
}

export interface Overview {
  devices: {
    nodes: Record<string, number>;
    node_connectivity: Record<string, number>;
    gateways: Record<string, number>;
    gateway_connectivity: Record<string, number>;
    public: number;
    sensor_error_nodes: number;
    battery_low_nodes: number;
  };
  ingest_24h: { batches: number; accepted: number; duplicates: number; rejected: number; error_batches: number; stale_batches: number };
  data_24h: { hours: number; coverage_avg: number | null; recompute_queue: number };
  forecast: {
    nodes: number;
    latest_input_hour: string | null;
    latest_status: Record<string, number>;
    not_forecastable: { node_id: number; station_code: string; status: string; eta_hours: number | null }[];
    mae_7d: number | null;
    persistence_mae_7d: number | null;
    pairs_7d: number;
  };
  system: {
    model_loaded: boolean;
    outbox_failed: number;
    outbox_lag_s: number | null;
    pipeline_pending_hours: number;
    security_warning_24h: number;
    security_critical_24h: number;
  };
  alerts: { open: number; by_severity: Partial<Record<Severity, number>> };
  todo: { kind: "critical_alerts" | "pending_devices" | "sensor_error" | "battery_low" | "not_forecastable" | "security_warning"; count: number; target: string }[];
}

export interface MlModel {
  id: number;
  dir_name: string;
  model_version: string;
  algorithm: string;
  nan_policy: string;
  horizons: number[];
  required_history_hours: number;
  feature_count: number;
  bundle_sha256: string;
  dataset_sha256: string | null;
  library_versions: Record<string, string> | null;
  metrics: Record<string, { n_trees?: number; test_mae?: number; val_mae?: number; test_rmse?: number }>;
  status: "available" | "invalid" | "missing";
  status_reason: string | null;
  is_active: boolean;
  activated_at: string | null;
  last_loaded_at: string | null;
}

export interface ForecastRun {
  id: number;
  node_id: number;
  model_id: number;
  trigger: "schedule" | "manual";
  issue_kind: "on_time" | "late" | "catchup" | "manual";
  input_hour: string;
  started_at: string;
  issued_at: string | null;
  status: "running" | "ok" | "insufficient_history" | "no_data" | "error";
  reason: string | null;
  missing_hours: number | null;
  eta_hours: number | null;
  attempt_count: number;
  next_attempt_at: string | null;
  duration_ms: number | null;
}

export interface NodeRunStatus {
  node_id: number;
  station_code: string;
  name: string;
  is_simulated: boolean;
  run: ForecastRun | null;
}

export interface AccuracyRow {
  horizon?: number;
  node?: number;
  day?: string;
  n: number;
  mae: number;
  rmse: number;
  bias: number;
  n_persistence: number;
  persistence_mae: number | null;
  skill: number | null;
}

export interface ComparePoint {
  target_hour: string;
  input_hour: string;
  predicted_aqi: number;
  actual_aqi: number | null;
  persistence_aqi: number | null;
  run_id: number;
  issue_kind: string;
}

export interface Health {
  version: string;
  process_id: string;
  app_role: string;
  uptime_s: number;
  db: { status: string; server_version: string; size_bytes: number; extensions: Record<string, string | null> };
  model: { loaded_sha256: string | null; loaded_dir: string | null; active_sha256: string | null; in_sync: boolean };
  scheduler: { active_here: boolean; running: boolean; jobs: { job: string; status: string; finished_at: string | null; last_ok_at: string | null; error: string | null }[] };
  outbox: { pending: number; failed: number; lag_s: number | null };
  disk: { total_bytes: number; used_bytes: number; used_pct: number; level: "ok" | "warning" | "critical"; warn_pct: number; critical_pct: number };
  tables: { table: string; bytes: number; chunks: number | null; compressed_chunks: number | null }[];
}

export interface JobRun {
  id: number;
  job: string;
  process_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  status: string;
  stats: unknown;
  error: string | null;
}

export interface SecurityEvent {
  id: number;
  occurred_at: string;
  kind: string;
  severity: "info" | "warning" | "critical";
  source_ip: string | null;
  gateway_id: string | null;
  node_id: number | null;
  user_id: number | null;
  details: unknown;
}

export interface OutboxEvent {
  id: number;
  created_at: string;
  kind: string;
  partition_key: string | null;
  payload: unknown;
  available_at: string;
  attempts: number;
  status: "pending" | "done" | "failed";
  processed_at: string | null;
  last_error: string | null;
}

export interface AuditLog {
  id: number;
  occurred_at: string;
  user_id: number | null;
  username: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  changes: unknown;
  ip: string | null;
}

// ---------- cảnh báo (M5, backend_design 9, 11.8) ----------

export type Severity = "info" | "warning" | "critical";
export type AlertStatus = "open" | "acknowledged" | "resolved";
export type AlertKind = "threshold" | "node_offline" | "gateway_offline" | "battery_low" | "sensor_error";

export interface AlertItem {
  id: number;
  rule_id: number | null;
  rule_name: string | null;
  kind: AlertKind;
  severity: Severity;
  peak_severity: Severity;
  subject_type: "node" | "gateway";
  node_id: number | null;
  station_code: string | null;
  node_name: string | null;
  gateway_id: string | null;
  gateway_name: string | null;
  metric: string | null;
  peak_value: number | null;
  last_value: number | null;
  status: AlertStatus;
  message: string;
  opened_at: string;
  last_triggered_at: string;
  trigger_count: number;
  acknowledged_at: string | null;
  resolved_at: string | null;
  resolution: "auto" | "manual" | null;
}

export interface AlertPage extends Page<AlertItem> {
  open_by_severity: Partial<Record<Severity, number>>;
}

export interface AlertEventItem {
  id: number;
  event: "opened" | "escalated" | "deescalated" | "resolved" | "acknowledged" | "late_exceedance";
  severity: Severity | null;
  value: number | null;
  occurred_at: string;
  recorded_at: string;
  details: Record<string, unknown> | null;
}

export interface AlertDetail extends Omit<AlertItem, "gateway_name"> {
  first_value: number | null;
  note: string | null;
  events: AlertEventItem[];
  notifications: { id: number; alert_event_id: number; channel: string; status: string; attempts: number; last_error: string | null; sent_at: string | null; created_at: string | null }[];
}

export interface AlertLevel {
  severity: Severity;
  threshold: number;
  clear_threshold: number;
}

export interface AlertRule {
  id: number;
  name: string;
  kind: AlertKind | "forecast";
  metric: string | null;
  basis: "sample" | "hourly" | "forecast" | null;
  operator: ">" | ">=" | "<" | "<=" | null;
  levels: AlertLevel[];
  severity: Severity | null;
  node_id: number | null;
  enabled: boolean;
  updated_at: string | null;
}

// --- M6: người dùng, cấu hình, dữ liệu (auth/router_admin, system/router_admin, dataops/router_admin) ---

export interface UserRow {
  id: number;
  username: string;
  full_name: string | null;
  role: "admin" | "operator";
  is_active: boolean;
  last_login_at: string | null;
  locked_until: string | null; // tạm khóa do đăng nhập sai nhiều lần
  password_changed_at: string;
  active_sessions: number;
}

export interface UserSession {
  sid: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  user_agent: string | null;
  ip: string | null;
  current: boolean;
}

export type SettingGroup = "public" | "devices" | "quality" | "limits" | "telegram" | "system" | "forecast";

export interface SettingItem {
  key: string;
  value: unknown;
  default: unknown;
  group: SettingGroup;
  editable: boolean;
  kind: "int" | "float" | "bool" | "choice" | "station" | "readonly";
  min: number | null;
  max: number | null;
  choices: string[];
  updated_at: string | null;
  updated_by: string | null;
}

export interface CompletenessRow {
  id: number;
  station_code: string;
  name: string;
  status: string;
  is_simulated: boolean;
  samples: (number | null)[]; // theo thứ tự `hours`; null = không có dòng node_hourly
  excluded: number[];
  coverage: (number | null)[];
}

export interface Completeness {
  from: string;
  to: string;
  hours: string[]; // nhãn giờ (hour_end), ISO +07:00
  nodes: CompletenessRow[];
}
