// The older shape of /v1/refunds. It stays as it is for the apps that use it.
// New apps use /v1/jobs, which also has refunds.
import { z } from "zod";
import {
  cents,
  currency,
  jobFromRow,
  note,
  orderId,
  orderTotal,
  paymentReference,
  rowOf,
  simulate,
  withNewNames,
  type JobStatus,
} from "./job.js";

export const refundFields = {
  order_id: orderId,
  amount_cents: cents,
  currency,
  payment_reference: paymentReference,
};
export const RefundInput = withNewNames(
  z.strictObject({ ...refundFields, reason: note, simulate, order_total_cents: orderTotal }),
);

export const REFUND_STATUS = {
  processing: ["waiting", "processing"],
  paid: ["done"],
  needs_attention: ["needs_attention"],
  cancelled: ["cancelled"],
} satisfies Record<string, JobStatus[]>;
export type RefundStatus = keyof typeof REFUND_STATUS;
const refundStatus = (s: JobStatus): RefundStatus =>
  s === "done" ? "paid" : s === "waiting" ? "processing" : s;

export const refundFromRow = (r: any) => {
  const { type: _, status, note: reason, result_id: payment_id, ...rest } = jobFromRow(r);
  return { ...rest, status: refundStatus(status), reason, payment_id };
};
export const refundFromEngine = (j: any) => refundFromRow(rowOf(j));
