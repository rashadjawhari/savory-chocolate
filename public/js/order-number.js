// Order numbers count up separately for each branch: ALEY.1, ALEY.2, … and ARAMOUN.1, ARAMOUN.2, …
//
// `order_code` holds that number and is what people see. `code` stays long and random, and is only used
// inside the tracking link: that page is public, so if ALEY.7 opened it, anyone could try ALEY.6, ALEY.5, …
// and see other customers' orders.

// "Aley" -> "ALEY". Empty when the name has no English letters or digits; those orders keep the random code.
export function numberPrefix(branchName) {
  return String(branchName || '').normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 14);
}

// What to show people. Orders from before the numbering (or saved without a number) show their code.
export function shownNumber(order) {
  return order?.order_code || order?.code || '';
}
