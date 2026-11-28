import { EVENT_NAME, PAYEE } from "@/lib/payment";

// Aviso de que o uso é liberado mediante pagamento ao HorisOs.
export function PaymentNotice({ what, paymentInfo }: { what: "bolão" | "bingo"; paymentInfo?: string }) {
  return (
    <div className="msg warn">
      <div>
        💸 <b>Para usar o {what}, faça o pagamento ao {PAYEE}</b> e peça para ele liberar o seu acesso: o uso só é
        liberado mediante pagamento.
      </div>
      <div style={{ marginTop: ".35rem" }}>
        🎮 Este é o <b>{EVENT_NAME}</b>.
      </div>
      {paymentInfo && <div className="payinfo" style={{ marginTop: ".35rem" }}>{paymentInfo}</div>}
    </div>
  );
}
