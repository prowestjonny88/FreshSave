export const inventoryCategories = [
  { label: "Fruits & vegetables", categories: ["produce"] },
  { label: "Dairy & eggs", categories: ["dairy"] },
  { label: "Meat, seafood & frozen", categories: ["meat", "frozen"] },
  { label: "Bakery", categories: ["bakery"] },
  { label: "Pantry & drinks", categories: ["pantry", "drinks"] },
  { label: "Other", categories: ["others"] },
];

export type InventoryCounts = Record<"active" | "d1" | "d3" | "d7" | "expired" | "history", number>;
