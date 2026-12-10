export const customerTabs = ["Print", "Shops", "Orders", "Messages"] as const;
export type CustomerTab = (typeof customerTabs)[number];
export const customerTabRoutes = {
  Print: "/home",
  Shops: "/shops",
  Orders: "/orders",
  Messages: "/messages",
} as const;
const pathTabs: Readonly<Record<string, CustomerTab>> = {
  "/home": "Print",
  "/shops": "Shops",
  "/shop": "Shops",
  "/orders": "Orders",
  "/order": "Orders",
  "/messages": "Messages",
  "/conversation": "Messages",
};
export function tabForPath(path: string): CustomerTab | null {
  return pathTabs[path.replace(/\/+$/, "") || "/"] || null;
}
