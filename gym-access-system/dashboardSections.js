// Describe complete data requirements so compatible screens can share a response.
const membership=['members','memberships','payments','membership_plans','pending_case_removals','whatsapp_templates'];
const pt=[...membership,'pt_contracts','pt_payments','pt_trainers'];
const reviews=[...membership,'member_reviews','member_review_history'];
const finance=[...pt,'historical_receipts'];
const navigation=[...new Set([...finance,...reviews,'enquiries','expenses','staff'])];
const sections={
 admissions:membership,renewals:membership,renewed:membership,members:membership,
 pt,pending:pt,enquiries:['enquiries','whatsapp_templates'],
 review:reviews,leads:[...reviews,'enquiries'],finance,
 sales:[...finance,'expenses'],expenses:['expenses'],team:['staff'],messages:['whatsapp_templates'],
 attendance:['members','memberships','membership_plans','attendance','whatsapp_templates'],
 parameters:['members','memberships','member_private_details'],
 whatsapp:[],operations:['sync_jobs','audit_logs'],fingerprint:[],navigation,
 overview:[...navigation,'enquiry_followups','migration_records'],
};
const independentPages=Object.keys(sections).filter(p=>!['navigation','overview','parameters','attendance'].includes(p));
function dashboardSection(page,role){
 if(role==='trainer')return {tables:['members','attendance'],loadedPages:['overview','members','attendance']};
 const tables=sections[page];
 // Range-dependent reports must never reuse a response built for another range.
 const loadedPages=tables?independentPages.filter(p=>sections[p].every(t=>tables.includes(t))):[];
 return {tables,loadedPages:[...new Set([page,...loadedPages])]};
}
module.exports={dashboardSection};
