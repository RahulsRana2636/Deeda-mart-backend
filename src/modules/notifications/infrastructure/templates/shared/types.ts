export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface EmailItemRow {
  productName: string;
  quantity: number;
  unitPrice?: number;
  lineTotal: number;
}
