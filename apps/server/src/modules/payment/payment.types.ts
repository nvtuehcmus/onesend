export type PaymentKind = "simulated" | "sepay";

export interface TransferAccount {
  bankBin: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface PayableOrder {
  reference: string;
  amountVnd: number;
}

export interface NoticeRequest {
  headers: Headers;
  body: string;
}

export interface PaymentNotice {
  transactionId: string;
  amountVnd: number;
  text: string;
}
