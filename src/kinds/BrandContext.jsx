// The resolved brand, for components. main.jsx resolves it once and wraps the
// tree; nothing changes it afterwards.
import { createContext, useContext } from "react";
import { brandConfig, DEFAULT_BRAND } from "../brand/index.js";

const BrandContext = createContext(brandConfig(DEFAULT_BRAND));

export function BrandProvider({ brand, children }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

export function useBrand() {
  return useContext(BrandContext);
}
