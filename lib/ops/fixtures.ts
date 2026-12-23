import type { Invoice } from "./types";
export const fixtures: Invoice[] = [
  {
    fixture_id: "PKG-18500",
    supplier: { en: "Al Noor Packaging LLC", ar: "النور للتغليف ذ.م.م" },
    description: {
      en: "Packaging · missing VAT split",
      ar: "تغليف · تفاصيل الضريبة مفقودة",
    },
    net_fils: 1850000,
    trn: "100123456789012",
    category: "packaging",
    source: "whatsapp",
    transcript: {
      en: "Please process the packaging invoice — AED 18,500 before VAT. VAT split not provided.",
      ar: "يرجى معالجة فاتورة التغليف — ١٨٬٥٠٠ درهم قبل الضريبة. لم تُرفق تفاصيل الضريبة.",
    },
  },
  {
    fixture_id: "SVC-4200",
    supplier: { en: "Dubai Office Services", ar: "دبي للخدمات المكتبية" },
    description: {
      en: "Office services · VAT included in split",
      ar: "خدمات مكتبية · تفاصيل الضريبة مرفقة",
    },
    net_fils: 420000,
    supplied_vat_fils: 21000,
    trn: "100987654321098",
    category: "services",
    source: "pdf",
    transcript: {
      en: "OFFICE-042 · Monthly office services. Net AED 4,200 + VAT AED 210 = AED 4,410.",
      ar: "OFFICE-042 · خدمات مكتبية شهرية. الصافي ٤٬٢٠٠ + الضريبة ٢١٠ = ٤٬٤١٠ درهم.",
    },
  },
  {
    fixture_id: "FINE-6500",
    supplier: {
      en: "Emirates Fleet — demo notice",
      ar: "أسطول الإمارات — إشعار تجريبي",
    },
    description: { en: "Fine · invalid TRN", ar: "غرامة · رقم ضريبي غير صالح" },
    net_fils: 650000,
    supplied_vat_fils: 32500,
    trn: "987654321",
    category: "fines",
    source: "voice",
    transcript: {
      en: "“السلام عليكم، please check this fine — 6,500 dirhams. الـ TRN مو واضح، لا تدفع قبل الموافقة.”",
      ar: "«السلام عليكم، please check this fine — 6,500 dirhams. الـ TRN مو واضح، لا تدفع قبل الموافقة.»",
    },
  },
];
