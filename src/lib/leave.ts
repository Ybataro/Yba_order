// 請假系統常數與型別 — V2

// ── 假別清單 ──────────────────────────────────────────────
// quota：有年度額度（顯示剩餘天數、出現在假別餘額表）。其他假別依事件發生，不控額度
export const TRACKED_LEAVE_TYPES = [
  { id: 'annual_leave',      name: '特休',          defaultDays: 7,  requirePhoto: false, quota: true,  hint: '' },
  { id: 'sick_leave',        name: '病假',          defaultDays: 30, requirePhoto: true,  quota: true,  hint: '半薪' },
  { id: 'personal_leave',    name: '事假',          defaultDays: 14, requirePhoto: false, quota: true,  hint: '不給薪（含家庭照顧假）' },
  { id: 'comp_leave',        name: '補休',          defaultDays: 0,  requirePhoto: false, quota: true,  hint: '' },
  { id: 'public_holiday',    name: '國定假日',      defaultDays: 11, requirePhoto: false, quota: true,  hint: '' },
  { id: 'marriage_leave',    name: '婚假',          defaultDays: 14, requirePhoto: false, quota: true,  hint: '全薪' },
  { id: 'bereavement_leave', name: '喪假',          defaultDays: 0,  requirePhoto: false, quota: false, hint: '全薪。配偶、父母 8 天；子女、祖父母、配偶父母 6 天；兄弟姊妹、曾祖父母 3 天' },
  { id: 'menstrual_leave',   name: '生理假',        defaultDays: 0,  requirePhoto: false, quota: false, hint: '每月 1 天，半薪' },
  { id: 'family_care_leave', name: '家庭照顧假',    defaultDays: 7,  requirePhoto: false, quota: true,  hint: '併入事假計算，不給薪，不扣全勤' },
  { id: 'prenatal_leave',    name: '產檢假',        defaultDays: 0,  requirePhoto: false, quota: false, hint: '每次懷孕 7 天，全薪' },
  { id: 'maternity_leave',   name: '產假',          defaultDays: 0,  requirePhoto: false, quota: false, hint: '分娩 8 週（含例假日）。年資滿 6 個月全薪，未滿半薪' },
  { id: 'paternity_leave',   name: '陪產檢及陪產假', defaultDays: 0,  requirePhoto: false, quota: false, hint: '共 7 天，全薪' },
  { id: 'official_leave',    name: '公假',          defaultDays: 0,  requirePhoto: false, quota: false, hint: '全薪' },
  { id: 'injury_leave',      name: '公傷病假',      defaultDays: 0,  requirePhoto: false, quota: false, hint: '職業災害，照原薪資' },
  { id: 'other_leave',       name: '其他',          defaultDays: 0,  requirePhoto: false, quota: true,  hint: '' },
] as const

// ── 時段 ──────────────────────────────────────────────────
export const DAY_PARTS = [
  { id: 'full', name: '全天' },
  { id: 'am',   name: '上半天' },
  { id: 'pm',   name: '下半天' },
] as const

// ── 型別 ──────────────────────────────────────────────────
export type LeaveType = typeof TRACKED_LEAVE_TYPES[number]['id']
export type DayPart   = typeof DAY_PARTS[number]['id']

export type LeaveStatus =
  | 'pending'             // 員工已送出，等第一主管審核
  | 'approver1_approved'  // 第一主管已核准，等第二主管審核
  | 'manager_approved'    // 雙主管都已核准，等 admin 最終審核
  | 'approved'            // 完全核准，已寫入排班 + 扣假別餘額
  | 'rejected'            // 任一關駁回

export interface LeaveRequest {
  // ── 基本資料 ──
  id: string
  staff_id: string
  leave_type: LeaveType
  start_date: string
  end_date: string
  day_part: DayPart
  reason: string
  status: LeaveStatus
  leave_days: number
  created_at: string

  // ── V2 新增：送假必填 ──
  proxy_name: string              // 代理人姓名（必填，文字）
  other_leave_type_name: string   // 假別選「其他」時必填
  photo_submitted: boolean        // 病假診斷書是否已補傳

  // ── V2 新增：第一主管簽核 ──
  approver1_id: string | null
  approver1_at: string | null
  approver1_note: string          // 核准備注（必填）

  // ── V2 新增：第二主管簽核 ──
  approver2_id: string | null
  approver2_at: string | null
  approver2_note: string          // 核准備注（必填）

  // ── V2 新增：後台最終審核 ──
  reviewed_by: string | null      // admin staff_id
  reviewed_at: string | null
  admin_approve_note: string      // 後台核准備注（必填）

  // ── V2 新增：駁回記錄 ──
  rejected_by: string | null      // 任一關駁回者 staff_id
  rejected_at: string | null
  reject_reason: string           // 駁回原因

  // ── 向後相容：舊欄位保留（勿移除）──
  manager_reviewed_by: string | null   // 舊版主管審核，現由 approver2 接管
  manager_reviewed_at: string | null
}

export interface LeaveBalance {
  id: string
  staff_id: string
  leave_type: LeaveType
  year: number
  total_days: number
  used_days: number
}

// ── 請假觀察者（只看不簽）─────────────────────────────────
// 老闆的各單位隱藏帳號：能看到該單位所有請假資訊，但不出現核准/駁回按鈕。
// 簽核權仍只屬於 user_pins.is_leave_approver 的真主管。
// ⚠️ 新增隱藏帳號時要改這裡並重新部署。
const LEAVE_OBSERVER_IDS = [
  'staff_1772009863775', // 央（央廚）
  'staff_1772009874879', // 樂（樂華）
  'staff_1772009882783', // 興（興南）
]

/**
 * 本人是否為「只看不簽」的請假觀察者。
 * admin（老闆/闆娘）與上列隱藏帳號皆是。
 */
export function isLeaveObserver(staffId: string | undefined, role: string | undefined): boolean {
  if (!staffId) return false
  return role === 'admin' || LEAVE_OBSERVER_IDS.includes(staffId)
}

// ── 工具函式 ─────────────────────────────────────────────

export function calcLeaveDays(startDate: string, endDate: string, dayPart: DayPart): number {
  if (dayPart !== 'full') return 0.5
  const start = new Date(startDate + 'T00:00:00')
  const end   = new Date(endDate   + 'T00:00:00')
  return Math.round((end.getTime() - start.getTime()) / 86400000) + 1
}

export function getLeaveTypeName(id: string): string {
  return TRACKED_LEAVE_TYPES.find((t) => t.id === id)?.name ?? id
}

/** 剩餘天數；沒有年度額度的假別回傳 null。家庭照顧假併入事假計算 */
export function remainingDays(balances: { leave_type: string; total_days: number; used_days: number }[], type: LeaveType): number | null {
  if (!TRACKED_LEAVE_TYPES.find((t) => t.id === type)?.quota) return null
  const find = (id: string) => balances.find((b) => b.leave_type === id)
  const own = find(type)
  if (!own) return null
  const left = Number(own.total_days) - Number(own.used_days)
  if (type === 'personal_leave') return left - Number(find('family_care_leave')?.used_days ?? 0)
  if (type === 'family_care_leave') {
    const personal = find('personal_leave')
    return personal ? Math.min(left, Number(personal.total_days) - Number(personal.used_days) - Number(own.used_days)) : left
  }
  return left
}

/** 該假別是否要求上傳照片（病假） */
export function isPhotoRequired(leaveType: LeaveType): boolean {
  return TRACKED_LEAVE_TYPES.find((t) => t.id === leaveType)?.requirePhoto ?? false
}

/** 取得 LeaveStatus 的中文顯示標籤 */
export function getLeaveStatusLabel(status: LeaveStatus): string {
  switch (status) {
    case 'pending':            return '待主管審核'
    case 'approver1_approved': return '待第二主管審核'
    case 'manager_approved':   return '待最終審核'
    case 'approved':           return '已核准'
    case 'rejected':           return '已駁回'
  }
}
