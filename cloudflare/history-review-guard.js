// Server-only transaction helpers; never accept approval IDs from ordinary save requests.
export const approvalPredicate="EXISTS(SELECT 1 FROM history_edit_proposals WHERE proposal_id=? AND status='pending')";
export function approvalWrites(db,actor,proposal,auditId){
 if(!proposal)return [];
 return [db.prepare("UPDATE history_edit_proposals SET status='approved',reviewed_by_person_id=?,reviewed_at=CURRENT_TIMESTAMP,review_note=?,change_id=? WHERE proposal_id=? AND status='pending' AND EXISTS(SELECT 1 FROM change_history WHERE change_id=?)").bind(actor.personId,proposal.note||null,auditId,proposal.id,auditId)];
}
export async function verifyApproval(db,proposal,auditId){
 if(proposal&&!await db.prepare("SELECT 1 FROM history_edit_proposals WHERE proposal_id=? AND status='approved' AND change_id=?").bind(proposal.id,auditId).first())throw Error('Approval readback failed');
}
