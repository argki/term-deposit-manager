import { AlertTriangle, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  addTermYmdToIsoDate,
  calcTermYmdFromDates,
  calculateEstimatedInterest,
  formatTermYmd,
  getDepositTermYmd,
  isSameTermYmd,
  normalizeTermYmd,
  parseIsoDate,
  termYmdToTermYears,
} from '../../shared/deposits.js';
import type { DepositWithComputed, RolloverRequest, TermYmd } from '../../shared/types.js';
import type { CreateDepositInput } from '../api.js';

interface DepositFormModalProps {
  mode: 'create' | 'edit' | 'rollover';
  initialDeposit?: DepositWithComputed;
  existingBanks: string[];
  onClose: () => void;
  onSubmitCreate: (input: CreateDepositInput) => Promise<void>;
  onSubmitEdit: (id: string, input: CreateDepositInput) => Promise<void>;
  onSubmitRollover: (sourceId: string, input: RolloverRequest) => Promise<void>;
}

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function formatSlashDate(iso: string): string {
  return iso ? iso.replace(/-/g, '/') : '未入力';
}

function isReasonableIsoDate(iso: string): boolean {
  const parsed = parseIsoDate(iso);
  if (!parsed) return false;
  const year = parsed.getUTCFullYear();
  return year >= 1900 && year <= 2200;
}

function parseInputYmd(rawYears: string, rawMonths: string, rawDays: string): TermYmd {
  return normalizeTermYmd({
    years: Math.max(0, Math.floor(Number(rawYears) || 0)),
    months: Math.max(0, Math.floor(Number(rawMonths) || 0)),
    days: Math.max(0, Math.floor(Number(rawDays) || 0)),
  });
}

function hasAnyTerm(ymd: TermYmd): boolean {
  return ymd.years > 0 || ymd.months > 0 || ymd.days > 0;
}

export function DepositFormModal({
  mode,
  initialDeposit,
  existingBanks,
  onClose,
  onSubmitCreate,
  onSubmitEdit,
  onSubmitRollover,
}: DepositFormModalProps) {
  const isRollover = mode === 'rollover';
  const isEdit = mode === 'edit';

  const initialTerm: TermYmd = initialDeposit
    ? getDepositTermYmd(initialDeposit)
    : { years: 1, months: 0, days: 0 };
  const initialStartDate = isRollover
    ? (initialDeposit?.maturityDate ?? '')
    : (initialDeposit?.startDate ?? '');
  const initialMaturityDate =
    isRollover && initialDeposit
      ? (addTermYmdToIsoDate(initialDeposit.maturityDate, initialTerm) ?? '')
      : (initialDeposit?.maturityDate ?? '');

  const [bankName, setBankName] = useState(initialDeposit?.bankName ?? '');
  const [startDate, setStartDate] = useState(initialStartDate);
  const [termYearsInput, setTermYearsInput] = useState(String(initialTerm.years));
  const [termMonthsInput, setTermMonthsInput] = useState(String(initialTerm.months));
  const [termDaysInput, setTermDaysInput] = useState(String(initialTerm.days));
  const [maturityDate, setMaturityDate] = useState(initialMaturityDate);
  const [baseRate, setBaseRate] = useState(
    isRollover ? '' : String(initialDeposit?.baseRate ?? ''),
  );
  const [campaignRate, setCampaignRate] = useState(
    isRollover ? '0' : String(initialDeposit?.campaignRate ?? '0'),
  );
  const [campaignNote, setCampaignNote] = useState(
    isRollover ? '' : (initialDeposit?.campaignNote ?? ''),
  );
  const [amount, setAmount] = useState(String(initialDeposit?.amount ?? ''));
  const [maturityInterest, setMaturityInterest] = useState(
    isEdit && initialDeposit?.maturityInterest !== null && initialDeposit?.maturityInterest !== undefined
      ? String(initialDeposit.maturityInterest)
      : '',
  );
  const [settledInterest, setSettledInterest] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  const committedRef = useRef<{
    startDate: string;
    maturityDate: string;
    term: TermYmd;
  }>({
    startDate: initialStartDate,
    maturityDate: initialMaturityDate,
    term: initialTerm,
  });

  const currentTerm = parseInputYmd(termYearsInput, termMonthsInput, termDaysInput);
  const numTerm = termYmdToTermYears(currentTerm);
  const numBase = Number(baseRate) || 0;
  const numCampaign = Number(campaignRate) || 0;
  const totalRate = Number((numBase + numCampaign).toFixed(4));
  const numAmount = Number(amount) || 0;
  const est = calculateEstimatedInterest(numAmount, totalRate, numTerm);

  const isDateOrderInvalid =
    isReasonableIsoDate(startDate) &&
    isReasonableIsoDate(maturityDate) &&
    maturityDate <= startDate;

  const derivedFromDates =
    isReasonableIsoDate(startDate) && isReasonableIsoDate(maturityDate)
      ? calcTermYmdFromDates(startDate, maturityDate)
      : null;
  const hasTermMismatch =
    derivedFromDates !== null && !isSameTermYmd(derivedFromDates, currentTerm);

  const applyTermInputs = (term: TermYmd) => {
    setTermYearsInput(String(term.years));
    setTermMonthsInput(String(term.months));
    setTermDaysInput(String(term.days));
  };

  /** 預入期間（年・月・日）確定チェック。確認ダイアログを開いた場合は true を返す */
  const checkAndCommitTerm = (onAfterConfirm?: () => void): boolean => {
    if (pendingConfirm) return true;
    const prev = committedRef.current;
    const next = parseInputYmd(termYearsInput, termMonthsInput, termDaysInput);
    applyTermInputs(next);

    if (isSameTermYmd(next, prev.term)) return false;

    if (!isReasonableIsoDate(startDate) || !hasAnyTerm(next)) {
      committedRef.current = { ...prev, term: next };
      return false;
    }

    const suggestedMaturity = addTermYmdToIsoDate(startDate, next);
    if (!suggestedMaturity) {
      committedRef.current = { ...prev, term: next };
      return false;
    }

    if (!maturityDate) {
      setMaturityDate(suggestedMaturity);
      committedRef.current = { ...prev, maturityDate: suggestedMaturity, term: next };
      return false;
    }

    if (suggestedMaturity === maturityDate) {
      committedRef.current = { ...prev, term: next };
      return false;
    }

    setPendingConfirm({
      title: '満期日の変更確認',
      message: `預入期間が「${formatTermYmd(prev.term)}」から「${formatTermYmd(next)}」に変更されました。満期日を ${formatSlashDate(maturityDate)} から ${formatSlashDate(suggestedMaturity)} に更新しますか？`,
      confirmLabel: '満期日を更新する',
      cancelLabel: 'キャンセル（元に戻す）',
      onConfirm: () => {
        setMaturityDate(suggestedMaturity);
        committedRef.current = { ...prev, maturityDate: suggestedMaturity, term: next };
        setPendingConfirm(null);
        onAfterConfirm?.();
      },
      onCancel: () => {
        applyTermInputs(prev.term);
        setMaturityDate(prev.maturityDate);
        setPendingConfirm(null);
      },
    });
    return true;
  };

  /** 満期日 onChange 時：有効な日付になったら即座に判定・確認ダイアログを表示 */
  const handleMaturityChange = (nextMaturity: string) => {
    setMaturityDate(nextMaturity);
    if (pendingConfirm) return;

    const prev = committedRef.current;
    if (!nextMaturity) {
      committedRef.current = { ...prev, maturityDate: '' };
      return;
    }
    if (!isReasonableIsoDate(nextMaturity) || nextMaturity === prev.maturityDate) return;
    if (!isReasonableIsoDate(startDate)) {
      committedRef.current = { ...prev, maturityDate: nextMaturity };
      return;
    }

    const derived = calcTermYmdFromDates(startDate, nextMaturity);
    if (!derived) {
      committedRef.current = { ...prev, maturityDate: nextMaturity };
      return;
    }

    if (!hasAnyTerm(prev.term)) {
      applyTermInputs(derived);
      committedRef.current = { ...prev, maturityDate: nextMaturity, term: derived };
      return;
    }

    if (isSameTermYmd(derived, prev.term)) {
      committedRef.current = { ...prev, maturityDate: nextMaturity };
      return;
    }

    setPendingConfirm({
      title: '預入期間の変更確認',
      message: `満期日が ${formatSlashDate(prev.maturityDate)} から ${formatSlashDate(nextMaturity)} に変更されました。預入期間を「${formatTermYmd(prev.term)}」から「${formatTermYmd(derived)}」に更新しますか？`,
      confirmLabel: '預入期間を更新する',
      cancelLabel: 'キャンセル（元に戻す）',
      onConfirm: () => {
        applyTermInputs(derived);
        committedRef.current = { ...prev, maturityDate: nextMaturity, term: derived };
        setPendingConfirm(null);
      },
      onCancel: () => {
        setMaturityDate(prev.maturityDate);
        applyTermInputs(prev.term);
        setPendingConfirm(null);
      },
    });
  };

  /** 預入日 onChange 時：有効な日付になったら即座に判定・確認ダイアログを表示 */
  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    if (pendingConfirm) return;

    const prev = committedRef.current;
    if (!nextStart) {
      committedRef.current = { ...prev, startDate: '' };
      return;
    }
    if (!isReasonableIsoDate(nextStart) || nextStart === prev.startDate) return;
    if (!hasAnyTerm(prev.term)) {
      if (isReasonableIsoDate(maturityDate)) {
        const derived = calcTermYmdFromDates(nextStart, maturityDate);
        if (derived) {
          applyTermInputs(derived);
          committedRef.current = { ...prev, startDate: nextStart, term: derived };
          return;
        }
      }
      committedRef.current = { ...prev, startDate: nextStart };
      return;
    }

    const suggestedMaturity = addTermYmdToIsoDate(nextStart, prev.term);
    if (!suggestedMaturity) {
      committedRef.current = { ...prev, startDate: nextStart };
      return;
    }

    if (!maturityDate) {
      setMaturityDate(suggestedMaturity);
      committedRef.current = { ...prev, startDate: nextStart, maturityDate: suggestedMaturity };
      return;
    }

    if (suggestedMaturity === maturityDate) {
      committedRef.current = { ...prev, startDate: nextStart };
      return;
    }

    setPendingConfirm({
      title: '満期日の変更確認',
      message: `預入日が ${formatSlashDate(prev.startDate)} から ${formatSlashDate(nextStart)} に変更されました。満期日を ${formatSlashDate(maturityDate)} から ${formatSlashDate(suggestedMaturity)} に更新しますか？`,
      confirmLabel: '満期日を更新する',
      cancelLabel: '満期日は変更しない',
      onConfirm: () => {
        setMaturityDate(suggestedMaturity);
        committedRef.current = { ...prev, startDate: nextStart, maturityDate: suggestedMaturity };
        setPendingConfirm(null);
      },
      onCancel: () => {
        committedRef.current = { ...prev, startDate: nextStart };
        setPendingConfirm(null);
      },
    });
  };

  const executeSubmit = async (submitTerm: TermYmd) => {
    setError(null);
    setSubmitting(true);
    try {
      const submitTermYears = termYmdToTermYears(submitTerm);

      if (isRollover && initialDeposit) {
        await onSubmitRollover(initialDeposit.id, {
          bankName: bankName.trim(),
          startDate: startDate.trim() || null,
          maturityDate: maturityDate.trim(),
          termYears: submitTermYears,
          termYmd: submitTerm,
          baseRate: numBase,
          campaignRate: numCampaign,
          campaignNote: campaignNote.trim(),
          amount: numAmount,
          settledInterest: settledInterest.trim() ? Number(settledInterest) : null,
        });
      } else {
        const payload: CreateDepositInput = {
          bankName: bankName.trim(),
          startDate: startDate.trim() || null,
          maturityDate: maturityDate.trim(),
          termYears: submitTermYears,
          termYmd: submitTerm,
          baseRate: numBase,
          campaignRate: numCampaign,
          totalRate,
          campaignNote: campaignNote.trim(),
          amount: numAmount,
          maturityInterest: maturityInterest.trim() ? Number(maturityInterest) : null,
        };
        if (isEdit && initialDeposit) {
          await onSubmitEdit(initialDeposit.id, payload);
        } else {
          await onSubmitCreate(payload);
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingConfirm) return;

    if (isDateOrderInvalid) {
      setError('満期日は預入日より後の日付を指定してください。');
      return;
    }

    // Enterキー送信など onBlur を通らずに送信された場合にも未確認の変更をチェック
    const pausedForConfirm = checkAndCommitTerm();
    if (pausedForConfirm) return;

    const submitTerm = parseInputYmd(termYearsInput, termMonthsInput, termDaysInput);
    await executeSubmit(submitTerm);
  };

  const title =
    mode === 'rollover'
      ? '積替（ロールオーバー）登録'
      : mode === 'edit'
        ? '定期預金の編集'
        : '新規定期預金の登録';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="閉じる">
            <X size={16} />
          </button>
        </div>

        {isRollover && initialDeposit && (
          <div className="banner banner-info" style={{ marginBottom: 14 }}>
            <div>
              <strong>積替元:</strong> {initialDeposit.bankName} / 満期{' '}
              {initialDeposit.maturityDate.replace(/-/g, '/')} / 金利{' '}
              {initialDeposit.totalRate.toFixed(2)}% /{' '}
              {initialDeposit.amount.toLocaleString('ja-JP')} 円
              <br />
              <span className="sub-text">
                登録すると積替元は自動的に「積替済（無効）」になり、履歴が紐づきます。
              </span>
            </div>
          </div>
        )}

        {error && <div className="banner banner-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="dep-bank">銀行名 *</label>
              <input
                id="dep-bank"
                className="input"
                list="bank-suggestions"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="例: A銀行, B銀行"
              />
              <datalist id="bank-suggestions">
                {existingBanks.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>

            <div className="form-field">
              <label htmlFor="dep-amount">預入金額（円） *</label>
              <input
                id="dep-amount"
                className="input"
                type="number"
                min={0}
                step={1}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="例: 1000000"
              />
            </div>

            <div className="form-field">
              <label htmlFor="dep-start">預入日（任意・満期日を自動計算）</label>
              <input
                id="dep-start"
                className="input"
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="dep-term-years">預入期間</label>
              <div
                className="term-split-input"
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    checkAndCommitTerm();
                  }
                }}
              >
                <div className="term-split-unit">
                  <input
                    id="dep-term-years"
                    className="input"
                    type="number"
                    min={0}
                    step={1}
                    value={termYearsInput}
                    onChange={(e) => setTermYearsInput(e.target.value)}
                    aria-label="預入期間（年）"
                  />
                  <span>年</span>
                </div>
                <div className="term-split-unit">
                  <input
                    id="dep-term-months"
                    className="input"
                    type="number"
                    min={0}
                    max={11}
                    step={1}
                    value={termMonthsInput}
                    onChange={(e) => setTermMonthsInput(e.target.value)}
                    aria-label="預入期間（ヶ月）"
                  />
                  <span>ヶ月</span>
                </div>
                <div className="term-split-unit">
                  <input
                    id="dep-term-days"
                    className="input"
                    type="number"
                    min={0}
                    step={1}
                    value={termDaysInput}
                    onChange={(e) => setTermDaysInput(e.target.value)}
                    aria-label="預入期間（日）"
                  />
                  <span>日</span>
                </div>
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="dep-maturity">満期日 *</label>
              <input
                id="dep-maturity"
                className="input"
                type="date"
                required
                value={maturityDate}
                onChange={(e) => handleMaturityChange(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="dep-base-rate">基本金利（%） *</label>
              <input
                id="dep-base-rate"
                className="input"
                type="number"
                min={0}
                step={0.01}
                required
                value={baseRate}
                onChange={(e) => setBaseRate(e.target.value)}
                placeholder="例: 1.00"
              />
            </div>

            <div className="form-field">
              <label htmlFor="dep-camp-rate">キャンペーン上乗せ（%）</label>
              <input
                id="dep-camp-rate"
                className="input"
                type="number"
                min={0}
                step={0.01}
                value={campaignRate}
                onChange={(e) => setCampaignRate(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="dep-note">キャンペーン名・メモ</label>
              <input
                id="dep-note"
                className="input"
                value={campaignNote}
                onChange={(e) => setCampaignNote(e.target.value)}
                placeholder="例: +0.25%, 特別キャンペーン"
              />
            </div>

            {isRollover ? (
              <div className="form-field full">
                <label htmlFor="dep-settled">積替元の受取利息（円・任意）</label>
                <input
                  id="dep-settled"
                  className="input"
                  type="number"
                  min={0}
                  value={settledInterest}
                  onChange={(e) => setSettledInterest(e.target.value)}
                  placeholder="解約・満期で受け取った利息があれば入力"
                />
              </div>
            ) : (
              <div className="form-field full">
                <label htmlFor="dep-interest">満期利息・実績受取額（円・任意）</label>
                <input
                  id="dep-interest"
                  className="input"
                  type="number"
                  min={0}
                  value={maturityInterest}
                  onChange={(e) => setMaturityInterest(e.target.value)}
                  placeholder="未入力の場合は税引後目安を自動表示します"
                />
              </div>
            )}
          </div>

          {isDateOrderInvalid && (
            <div className="banner banner-error" style={{ marginTop: 12, marginBottom: 0 }}>
              満期日は預入日より後の日付を指定してください。
            </div>
          )}

          {hasTermMismatch && derivedFromDates && (
            <div className="banner banner-warning" style={{ marginTop: 12, marginBottom: 0 }}>
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>
                預入日〜満期日から算出した期間（
                <strong>{formatTermYmd(derivedFromDates)}</strong>
                ）と入力中の預入期間（
                <strong>{formatTermYmd(currentTerm)}</strong>
                ）が異なります。
              </span>
            </div>
          )}

          <div className="banner banner-info" style={{ marginTop: 14, marginBottom: 0 }}>
            <span>
              預入期間: <strong>{formatTermYmd(currentTerm)}</strong> ／ 適用金利合計:{' '}
              <strong>{totalRate.toFixed(2)}%</strong> ／ 概算満期利息: 税引前{' '}
              <strong>{est.gross.toLocaleString('ja-JP')} 円</strong>・税引後{' '}
              <strong>{est.net.toLocaleString('ja-JP')} 円</strong>
            </span>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              キャンセル
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '保存中...' : isRollover ? '積替を確定' : '保存する'}
            </button>
          </div>
        </form>

        {pendingConfirm && (
          <div className="modal-backdrop confirm-backdrop" role="dialog" aria-modal="true">
            <div className="modal-panel confirm-panel" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={18} style={{ color: '#b45309' }} />
                  {pendingConfirm.title}
                </h2>
              </div>
              <p style={{ margin: '0 0 16px', fontSize: '0.92rem', lineHeight: 1.6 }}>
                {pendingConfirm.message}
              </p>
              <div className="modal-footer" style={{ marginTop: 0 }}>
                <button type="button" className="btn" onClick={pendingConfirm.onCancel}>
                  {pendingConfirm.cancelLabel}
                </button>
                <button type="button" className="btn btn-primary" onClick={pendingConfirm.onConfirm}>
                  {pendingConfirm.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
