// The meeting lists this function may read. Only these: the app names a fellowship, never an address.
// AA has no open national list. Each entry is one local AA office's own published list ("12 Step Meeting List"
// feed), with the middle of its area and how far its meetings reach (worked out from the list itself). Checked live
// 2026-11-15. A city that isn't here has a list that is closed to other apps, or none.
import type { Feed } from './normalize.ts';

export const AA_FEEDS: Feed[] = [
  { id: 'aa-phoenix', name: "Phoenix", state: "Arizona", url: 'https://www.aaphoenix.org/wp-admin/admin-ajax.php?action=meetings', lat: 33.476, lng: -112.003, reach: 45 },
  { id: 'aa-tucson', name: "Tucson", state: "Arizona", url: 'https://www.aatucson.org/wp-admin/admin-ajax.php?action=meetings', lat: 32.244, lng: -110.974, reach: 30 },
  { id: 'aa-little-rock', name: "Little Rock", state: "Arkansas", url: 'https://arkansascentraloffice.org/wp-admin/admin-ajax.php?action=meetings', lat: 35.095, lng: -92.814, reach: 140 },
  { id: 'aa-central-coast-slo', name: "Central Coast (SLO)", state: "California", url: 'https://www.sloaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 35.269, lng: -120.658, reach: 35 },
  { id: 'aa-east-bay', name: "East Bay", state: "California", url: 'https://eastbayaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 37.804, lng: -122.263, reach: 25 },
  { id: 'aa-fresno', name: "Fresno", state: "California", url: 'https://www.fresnoaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 36.753, lng: -119.787, reach: 55 },
  { id: 'aa-orange-county', name: "Orange County", state: "California", url: 'https://oc-aa.org/wp-admin/admin-ajax.php?action=meetings', lat: 33.717, lng: -117.864, reach: 20 },
  { id: 'aa-san-diego', name: "San Diego", state: "California", url: 'https://aasandiego.org/wp-admin/admin-ajax.php?action=meetings', lat: 32.749, lng: -117.113, reach: 35 },
  { id: 'aa-denver', name: "Denver", state: "Colorado", url: 'https://daccaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 39.71, lng: -104.987, reach: 25 },
  { id: 'aa-connecticut', name: "Connecticut", state: "Connecticut", url: 'https://www.ct-aa.org/wp-admin/admin-ajax.php?action=meetings', lat: 41.385, lng: -72.949, reach: 55 },
  { id: 'aa-jacksonville', name: "Jacksonville", state: "Florida", url: 'https://neflaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 30.291, lng: -81.633, reach: 40 },
  { id: 'aa-sarasota', name: "Sarasota", state: "Florida", url: 'https://aasrq.org/wp-admin/admin-ajax.php?action=meetings', lat: 27.387, lng: -82.531, reach: 15 },
  { id: 'aa-st-lucie', name: "St. Lucie", state: "Florida", url: 'https://aastlucieintergroup.com/wp-admin/admin-ajax.php?action=meetings', lat: 27.313, lng: -80.327, reach: 35 },
  { id: 'aa-atlanta', name: "Atlanta", state: "Georgia", url: 'https://atlantaaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 33.877, lng: -84.355, reach: 45 },
  { id: 'aa-savannah', name: "Savannah", state: "Georgia", url: 'https://www.savannahaa.com/wp-admin/admin-ajax.php?action=meetings', lat: 32.005, lng: -81.094, reach: 35 },
  { id: 'aa-maui', name: "Maui", state: "Hawaii", url: 'https://www.aamaui.org/wp-admin/admin-ajax.php?action=meetings', lat: 20.85, lng: -156.459, reach: 30 },
  { id: 'aa-indianapolis', name: "Indianapolis", state: "Indiana", url: 'https://indyaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 39.788, lng: -86.136, reach: 30 },
  { id: 'aa-kansas-city', name: "Kansas City", state: "Kansas", url: 'https://www.kc-aa.org/wp-admin/admin-ajax.php?action=meetings', lat: 39.009, lng: -94.594, reach: 125 },
  { id: 'aa-maine', name: "Maine", state: "Maine", url: 'https://csoaamaine.org/wp-admin/admin-ajax.php?action=meetings', lat: 44.048, lng: -70.213, reach: 125 },
  { id: 'aa-cape-cod', name: "Cape Cod", state: "Massachusetts", url: 'https://capecodaa.net/wp-admin/admin-ajax.php?action=meetings', lat: 41.695, lng: -70.287, reach: 25 },
  { id: 'aa-grand-rapids', name: "Grand Rapids", state: "Michigan", url: 'https://www.grandrapidsaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 42.982, lng: -85.668, reach: 50 },
  { id: 'aa-minneapolis-st-paul', name: "Minneapolis / St. Paul", state: "Minnesota", url: 'https://aaminneapolis.org/wp-admin/admin-ajax.php?action=meetings', lat: 44.965, lng: -93.299, reach: 40 },
  { id: 'aa-st-louis', name: "St. Louis", state: "Missouri", url: 'https://aastl.org/wp-admin/admin-ajax.php?action=meetings', lat: 38.612, lng: -90.419, reach: 130 },
  { id: 'aa-omaha', name: "Omaha", state: "Nebraska", url: 'https://omahaaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 41.247, lng: -95.985, reach: 60 },
  { id: 'aa-las-vegas', name: "Las Vegas", state: "Nevada", url: 'https://lvcentraloffice.org/wp-admin/admin-ajax.php?action=meetings', lat: 36.145, lng: -115.143, reach: 50 },
  { id: 'aa-santa-fe', name: "Santa Fe", state: "New Mexico", url: 'https://santafeaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 35.662, lng: -105.945, reach: 15 },
  { id: 'aa-new-york-city', name: "New York City", state: "New York", url: 'https://www.nyintergroup.org/wp-admin/admin-ajax.php?action=meetings', lat: 40.754, lng: -73.963, reach: 45 },
  { id: 'aa-syracuse', name: "Syracuse", state: "New York", url: 'https://aasyracuse.org/wp-admin/admin-ajax.php?action=meetings', lat: 43.07, lng: -76.145, reach: 35 },
  { id: 'aa-raleigh', name: "Raleigh", state: "North Carolina", url: 'https://www.raleighaa.com/wp-admin/admin-ajax.php?action=meetings', lat: 35.79, lng: -78.644, reach: 20 },
  { id: 'aa-cincinnati', name: "Cincinnati", state: "Ohio", url: 'https://aacincinnati.org/wp-admin/admin-ajax.php?action=meetings', lat: 39.117, lng: -84.501, reach: 30 },
  { id: 'aa-columbus', name: "Columbus", state: "Ohio", url: 'https://aacentralohio.org/wp-admin/admin-ajax.php?action=meetings', lat: 39.975, lng: -82.987, reach: 90 },
  { id: 'aa-oklahoma-city', name: "Oklahoma City", state: "Oklahoma", url: 'https://www.okcintergroup.org/wp-admin/admin-ajax.php?action=meetings', lat: 35.484, lng: -97.539, reach: 110 },
  { id: 'aa-central-oregon-bend', name: "Central Oregon (Bend)", state: "Oregon", url: 'https://www.coigaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 44.066, lng: -121.292, reach: 85 },
  { id: 'aa-nashville', name: "Nashville", state: "Tennessee", url: 'https://www.aanashville.org/wp-admin/admin-ajax.php?action=meetings', lat: 36.127, lng: -86.747, reach: 75 },
  { id: 'aa-houston', name: "Houston", state: "Texas", url: 'https://aahouston.org/wp-admin/admin-ajax.php?action=meetings', lat: 29.789, lng: -95.421, reach: 70 },
  { id: 'aa-san-antonio', name: "San Antonio", state: "Texas", url: 'https://aasanantonio.org/wp-admin/admin-ajax.php?action=meetings', lat: 29.512, lng: -98.495, reach: 150 },
  { id: 'aa-vermont', name: "Vermont", state: "Vermont", url: 'https://www.aavt.org/wp-admin/admin-ajax.php?action=meetings', lat: 44.198, lng: -72.975, reach: 95 },
  { id: 'aa-richmond', name: "Richmond", state: "Virginia", url: 'https://aarichmond.org/wp-admin/admin-ajax.php?action=meetings', lat: 37.546, lng: -77.499, reach: 60 },
  { id: 'aa-virginia-beach', name: "Virginia Beach", state: "Virginia", url: 'https://www.tidewaterintergroup.org/wp-admin/admin-ajax.php?action=meetings', lat: 36.847, lng: -76.139, reach: 30 },
  { id: 'aa-seattle', name: "Seattle", state: "Washington", url: 'https://seattleaa.org/wp-admin/admin-ajax.php?action=meetings', lat: 47.61, lng: -122.295, reach: 25 },
  { id: 'aa-spokane', name: "Spokane", state: "Washington", url: 'https://aaspokane.org/wp-admin/admin-ajax.php?action=meetings', lat: 47.659, lng: -117.423, reach: 20 },
  { id: 'aa-washington-d-c', name: "Washington D.C.", state: "Washington D.C.", url: 'https://aa-dc.org/wp-admin/admin-ajax.php?action=meetings', lat: 38.956, lng: -77.044, reach: 20 },
  { id: 'aa-madison', name: "Madison", state: "Wisconsin", url: 'https://aamadisonwi.org/wp-admin/admin-ajax.php?action=meetings', lat: 43.072, lng: -89.39, reach: 85 },
];

/** Fellowships that publish one list for everywhere. */
export const NATIONAL: Record<'dharma' | 'cma' | 'refuge', { name: string; url: string }> = {
  dharma: { name: 'Recovery Dharma', url: 'https://recoverydharma.org/wp-admin/admin-ajax.php?action=meetings' },
  cma: { name: 'Crystal Meth Anonymous', url: 'https://www.crystalmeth.org/wp-admin/admin-ajax.php?action=meetings' },
  refuge: { name: 'Refuge Recovery', url: 'https://refugerecoverymeetings.org/wp-admin/admin-ajax.php?action=meetings' },
};

/** NA's shared directory (BMLT), searched by place. */
export const NA_SEARCH = 'https://aggregator.bmltenabled.org/main_server/client_interface/json/';
/** The Online Intergroup of AA: online meetings by start time. */
export const AA_ONLINE = 'https://central-query.apps.code4recovery.org/api/v1/meetings';
