/**
 * Retailer sourcing helpers for the PARTS tab.
 *
 * Per the approved approach we generate deterministic retailer SEARCH links from a
 * part name (no scraping, no live prices). Each source chip opens the retailer's
 * search results for that part so the user can buy it, plus an optional datasheet
 * link when the part definition provides one.
 */

export interface RetailerSource {
  name: string;
  url: string;
  color: string;
  bg: string;
}

export function retailerSources(partName: string): RetailerSource[] {
  const q = encodeURIComponent(partName.trim());
  return [
    {
      name: 'AliExpress',
      url: `https://www.aliexpress.com/wholesale?SearchText=${q}`,
      color: '#ffffff',
      bg: '#e62e04',
    },
    {
      name: 'Amazon',
      url: `https://www.amazon.com/s?k=${q}`,
      color: '#111827',
      bg: '#ff9900',
    },
    {
      name: 'eBay',
      url: `https://www.ebay.com/sch/i.html?_nkw=${q}`,
      color: '#ffffff',
      bg: '#1668e3',
    },
  ];
}
