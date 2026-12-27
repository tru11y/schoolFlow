"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { periodLabel } from "@/core/domain/finance/billing";
import { recordPayment } from "./actions";
import { defaultPeriod, monthChoices } from "./payment-options";
import { StudentCombobox } from "./student-combobox";
import type { PayerSummary } from "./summaries";

const METHODS = [
  { value: "CASH", label: "Espèces" },
  { value: "MOBILE_MONEY", label: "Mobile Money" },
  { value: "TRANSFER", label: "Virement" },
  { value: "CHEQUE", label: "Chèque" },
] as const;

const field =
  "w-full rounded-2xl bg-canvas px-4 py-2.5 text-sm outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent";

interface Props {
  students: PayerSummary[];
  currency: string;
  defaultDescription: string;
  /** "YYYY-MM" of the current month, server-provided (anchor of the month dropdown). */
  currentPeriod: string;
  preselect?: string;
  onDone?: () => void;
}

const fmt = (n: number, currency: string) => `${n.toLocaleString("fr-FR")} ${currency}`;

const suggestedAmount = (s: PayerSummary) => String(s.balance > 0 ? s.balance : (s.fee ?? ""));

const customDescription = (p: string) => (p ? `Mensualité ${periodLabel(p)} (montant personnalisé)` : "");

const TYPE_TONES = {
  on: "bg-accent font-medium text-canvas",
  off: "bg-surface hover:bg-raised",
} as const;

export function PaymentForm({ students, currency, defaultDescription, currentPeriod, preselect, onDone }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [type, setType] = useState<"monthly" | "custom">("monthly");
  const [studentId, setStudentId] = useState(preselect ?? "");
  const pre = students.find((x) => x.id === preselect);
  // With a preselected student, default to their oldest unpaid month; the description
  // must follow that month, not the current one.
  const initialPeriod = pre ? defaultPeriod(monthChoices(currentPeriod, pre), currentPeriod) : currentPeriod;
  const [period, setPeriod] = useState(initialPeriod);
  const [amount, setAmount] = useState(() => (pre ? suggestedAmount(pre) : ""));
  const [amountTouched, setAmountTouched] = useState(false);
  const [description, setDescription] = useState(() => (pre ? `Mensualité ${periodLabel(initialPeriod)}` : defaultDescription));
  const [descriptionTouched, setDescriptionTouched] = useState(false);
  const [setAsFee, setSetAsFee] = useState(true);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string; href?: string } | null>(null);

  // One id per payment entered: submitting the same form twice records it only once.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const student = students.find((s) => s.id === studentId);
  const monthOptions = monthChoices(currentPeriod, student);

  const pick = (id: string) => {
    setStudentId(id);
    setMessage(null);
    const s = students.find((x) => x.id === id);
    setAmountTouched(false);
    setDescriptionTouched(false);
    if (!s) return;
    if (type === "monthly") {
      const p = defaultPeriod(monthChoices(currentPeriod, s), currentPeriod);
      setPeriod(p);
      setAmount(suggestedAmount(s));
      setDescription(`Mensualité ${periodLabel(p)}`);
    } else {
      const p = defaultPeriod(monthChoices(currentPeriod, s), currentPeriod);
      setPeriod(p);
      setDescription(customDescription(p));
      setAmount("");
    }
  };

  const switchType = (next: "monthly" | "custom") => {
    if (next === type) return;
    setType(next);
    setMessage(null);
    setAmountTouched(false);
    setDescriptionTouched(false);
    if (next === "custom") {
      // A custom payment keeps its month (editable) and its own amount; "Sans mois" is for one-off fees.
      setDescription(period ? customDescription(period) : "");
      if (student) setAmount("");
      return;
    }
    if (!period) setPeriod(currentPeriod);
    if (!student) return;
    const p = defaultPeriod(monthChoices(currentPeriod, student), currentPeriod);
    setPeriod(p);
    setAmount(suggestedAmount(student));
    setDescription(`Mensualité ${periodLabel(p)}`);
  };

  const changePeriod = (p: string) => {
    setPeriod(p);
    if (!descriptionTouched) setDescription(type === "custom" ? customDescription(p) : `Mensualité ${periodLabel(p)}`);
    if (type === "monthly" && student && !amountTouched) setAmount(suggestedAmount(student));
  };

  return (
    <form
      action={(fd) =>
        start(async () => {
          setMessage(null);
          const res = await recordPayment({ ...Object.fromEntries(fd), requestId });
          if (!res.ok) return setMessage({ tone: "error", text: res.error.fieldErrors ? "Vérifiez les champs." : res.error.message });
          if (res.data.status === "duplicate_month") {
            return setMessage({ tone: "error", text: `Un paiement est déjà enregistré pour cet élève ce mois-ci (${periodLabel(res.data.period)}).` });
          }
          setRequestId(crypto.randomUUID());
          const href = `/compta/receipt/${res.data.paymentId}`;
          setMessage({
            tone: "ok",
            text: res.data.alreadyRecorded
              ? "Ce paiement était déjà enregistré : il n'a pas été ajouté une seconde fois."
              : "Paiement enregistré. Le reçu PDF se télécharge.",
            href,
          });
          const a = document.createElement("a");
          a.href = href;
          a.download = "";
          a.click();
          router.refresh();
          onDone?.();
        })
      }
      className="grid gap-4"
    >
      <div role="radiogroup" aria-label="Type de paiement" className="flex gap-2">
        {(
          [
            { value: "monthly", label: "Mensualité" },
            { value: "custom", label: "Paiement personnalisé" },
          ] as const
        ).map((t) => (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={type === t.value}
            onClick={() => switchType(t.value)}
            className={`min-h-9 flex-1 rounded-2xl px-4 py-2 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-accent active:scale-95 ${type === t.value ? TYPE_TONES.on : TYPE_TONES.off}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <input type="hidden" name="type" value={type} />
      {period ? <input type="hidden" name="period" value={period} /> : null}

      <div className="grid gap-1 text-sm">Élève
        <StudentCombobox students={students} currency={currency} value={studentId} onChange={pick} />
      </div>

      <label className="grid gap-1 text-sm">
          Mois concerné
          <select value={period} onChange={(e) => changePeriod(e.target.value)} className={field}>
            {type === "custom" ? <option value="">Sans mois (autre frais : inscription, tenue…)</option> : null}
            {monthOptions.map((c) => (
              <option key={c.period} value={c.period} disabled={c.state === "paid"}>
                {periodLabel(c.period)}
                {c.state === "paid" ? " · déjà payé" : ""}
                {c.state === "due" ? " · impayé" : ""}
              </option>
            ))}
          </select>
        </label>

      {student ? (
        <dl className="grid grid-cols-3 gap-2 text-sm" aria-live="polite">
          <div className="rounded-2xl bg-sky/10 p-3"><dt className="text-xs text-ink/70">Mensualité</dt><dd className="font-semibold">{student.fee == null ? "—" : fmt(student.fee, currency)}</dd></div>
          <div className="rounded-2xl bg-mint/10 p-3"><dt className="text-xs text-ink/70">Solde dû</dt><dd className="font-semibold">{fmt(student.balance, currency)}</dd></div>
          <div className={`rounded-2xl p-3 ${student.arrears > 0 ? "bg-danger/10" : "bg-canvas"}`}><dt className="text-xs text-ink/70">Arriérés</dt><dd className="font-semibold">{fmt(student.arrears, currency)}</dd></div>
          {student.credit > 0 ? <p className="col-span-3 text-xs text-mint">Avance disponible pour les prochains mois : {fmt(student.credit, currency)}</p> : null}
        </dl>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Montant versé ({currency})
          <input
            name="amount"
            type="number"
            min={0}
            step="any"
            required
            value={amount}
            onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); }}
            className={field}
          />
        </label>
        <label className="grid gap-1 text-sm">Mode de règlement
          <select name="method" defaultValue="CASH" className={field}>
            {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
      </div>
      {type === "custom" && period ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="setAsMonthlyFee" checked={setAsFee} onChange={(e) => setSetAsFee(e.target.checked)} className="mt-1" />
          <span>
            Définir ce montant comme mensualité de l&apos;élève pour les autres mois
            <span className="block text-xs text-ink/60">Modifiable à tout moment depuis la fiche de l&apos;élève.</span>
          </span>
        </label>
      ) : null}
      <label className="grid gap-1 text-sm">Nature du paiement
        <select name="kind" defaultValue="TUITION" className={field}>
          <option value="TUITION">Scolarité (mensualité, acompte ou avance)</option>
          <option value="OTHER">Autre frais (inscription, fournitures…)</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">Description
        <input
          name="description"
          required
          maxLength={160}
          value={description}
          onChange={(e) => { setDescription(e.target.value); setDescriptionTouched(true); }}
          className={field}
        />
      </label>
      <label className="grid gap-1 text-sm">Référence du reçu (optionnel)
        <input name="reference" maxLength={80} className={field} />
      </label>

      {message ? (
        <p role={message.tone === "error" ? "alert" : "status"} className={`text-sm ${message.tone === "error" ? "text-danger" : "text-mint"}`}>
          {message.text}{" "}
          {message.href ? <a href={message.href} className="underline">Télécharger le reçu</a> : null}
        </p>
      ) : null}

      <button disabled={pending} className="min-h-12 rounded-2xl bg-accent px-5 font-medium text-canvas outline-none transition focus-visible:ring-2 focus-visible:ring-ink active:scale-95 disabled:opacity-60">
        {pending ? "Enregistrement…" : "Valider & Générer le Reçu PDF"}
      </button>
    </form>
  );
}
