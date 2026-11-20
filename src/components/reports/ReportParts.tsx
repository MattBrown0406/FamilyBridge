// Progress reports' parts, where the screens place them (the family file's Reports tab, a practice's page, Today).
//   ProReports({ row })          practice: authorizations, asking for one, making a report, reports made.
//   AuthorizationCards({ orgId }) person in recovery: that practice's requests (sign or decline), signed ones (revoke),
//                                reports made under them.
//   AuthorizationPrompt()        person in recovery: on Today, a request waiting for an answer.
export { ProReports } from '@/components/reports/ProReports';
export { AuthorizationCards, AuthorizationPrompt } from '@/components/reports/FamilyAuthorizations';
