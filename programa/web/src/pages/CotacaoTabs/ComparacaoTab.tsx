import { useConfirm } from '@/components/useConfirm';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import {
  approveAward,
  candidateKey,
  closeQuoteRequest,
  executeComparison,
  messageOf,
  previewComparison,
  setManualWinner,
  type ExcludedComparisonResponse,
  type QuantityMismatchInfo,
  type ComparisonResult,
  type ComparisonWeights,
  type SupplierReviewInput,
} from '@/services/quoteResponses';
import StarRating from '@/components/StarRating';
import {
  previewQuoteResponseReply,
  replyToQuoteResponse,
  type QuoteResponseReplyPreview,
} from '@/services/dispatch';
import { creditSupportQueryKey } from '@/services/creditSupport';
import { Modal } from '@/components/Modal';
import { Icon } from '@/components/icons';
import { InfoPopover } from '@/components/InfoPopover';
import { SupplierNotes } from '@/components/SupplierNotes';
import { PurchaseOrderModal, type PoConjuntaEnviada, type PurchaseOrderTarget } from './PurchaseOrderModal';
import { ComparacaoPorItem } from './ComparacaoPorItem';
import type { ItemDaCotacao } from './comparacaoPorItemHelpers';

function formatNumber(value: number | undefined | null, fractionDigits = 2): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

// Lead time exibido = maior leadTimeDays entre os itens da proposta (quando
// o pedido inteiro chega). Sem dado -> "—".
function formatLeadTime(days: number | undefined | null): string {
  return typeof days === 'number' && days > 0 ? `${days} dias` : '—';
}

// Origem informada pelo fornecedor (informativa; nao entra em score/landed cost):
// "Origem: <geral>" + ate 3 itens com origem propria ("· Produto: Porto") e "+N".
const MAX_ORIGIN_OVERRIDES_SHOWN = 3;
function formatOriginLine(r: ComparisonResult): string {
  const overrides = (r.itemOrigins ?? []).filter((entry) => entry.overridden);
  const shown = overrides.slice(0, MAX_ORIGIN_OVERRIDES_SHOWN).map(
    (entry) => ` · ${entry.productName ?? `Item ${entry.quoteRequestItemId}`}: ${entry.originPort ?? '—'}`,
  );
  const rest = overrides.length - shown.length;
  return `Origem: ${r.originPort ?? '—'}${shown.join('')}${rest > 0 ? ` · +${rest}` : ''}`;
}

// O modal de vencedora manual so precisa destes campos; assim uma proposta fora do ranking
// (item faltando) tambem pode ser escolhida. PR4a: `creditSupportRequestId`/`creditPartner`
// identificam a alternativa via parceiro (Credit Support) da mesma resposta.
type WinnerTarget = Pick<
  ComparisonResult,
  'quoteResponseId' | 'supplierId' | 'supplier' | 'creditSupportRequestId' | 'creditPartner'
>;

// PR4a: linha "via Parceiro" (alternativa de Credit Support). PR4b: a vencedora via parceiro
// recebe a Ordem de Compra (modal com alvo parceiro).
// Alvo do "Responder": linha do ranking ou entrada de "Fora do ranking" (contatos so' na linha).
type ReplyTargetInfo = WinnerTarget & Partial<Pick<ComparisonResult, 'contact' | 'partnerContact'>>;

function isViaPartner(r: { creditSupportRequestId?: number | null }): boolean {
  return typeof r.creditSupportRequestId === 'number' && r.creditSupportRequestId > 0;
}

// Quantidade divergente (todos os itens presentes): entra no ranking com o unitario cotado x
// quantidade PEDIDA; a linha mostra um chip que abre o detalhe. Ausente (historico) ou vazio -> null.
function quantityMismatchList(r: ComparisonResult): QuantityMismatchInfo[] | null {
  const mismatches = r.quantityMismatches ?? [];
  if (!r.quantityAdjusted || mismatches.length === 0) return null;
  return mismatches;
}

const formatQty = (value: number): string => value.toLocaleString('pt-BR');

// Contato (nome · e-mail) em spans separados: o nome nao quebra e o e-mail pode quebrar em qualquer ponto.
function ContactLine({ name, email }: { name?: string | null; email?: string | null }) {
  if (!name && !email) return null;
  return (
    <span className="cmp-row__contact">
      {name && <span className="cmp-row__contact-name">{name}</span>}
      {name && email ? ' · ' : ''}
      {email && <span className="cmp-row__email">{email}</span>}
    </span>
  );
}

// Motivo de uma proposta ter ficado fora do ranking, em portugues, so com as partes presentes.
function excludedReasonText(entry: ExcludedComparisonResponse): string {
  const names = (items: { quoteRequestItemId: number; productName: string }[]) =>
    items.map((item) => item.productName || `Item ${item.quoteRequestItemId}`).join(', ');
  const unavailable = entry.unavailableItems.length
    ? `temporariamente indisponível: ${names(entry.unavailableItems)}`
    : null;
  // PR4a: so alternativas via parceiro ficam 'stale' (o painel de Credit Support mostra o mesmo aviso).
  if (entry.reason === 'stale') {
    return 'a proposta do fornecedor mudou depois do encaminhamento (revogue e encaminhe de novo)';
  }
  if (entry.reason !== 'partial') {
    return `Temporariamente indisponível: ${names(entry.unavailableItems)}`;
  }
  const partial = entry.partial;
  const parts: string[] = [];
  if (partial?.missingItems.length) parts.push(`faltam itens: ${names(partial.missingItems)}`);
  if (partial?.quantityMismatches.length) {
    parts.push(
      `quantidade diferente em ${partial.quantityMismatches
        .map((m) => `${m.productName || `Item ${m.quoteRequestItemId}`} (pedido ${m.requested}, cotado ${m.offered})`)
        .join(', ')}`,
    );
  }
  if (partial?.extraItems.length) parts.push(`item não pertence mais à cotação: ${names(partial.extraItems)}`);
  if (partial?.duplicateItems.length) parts.push(`item duplicado: ${names(partial.duplicateItems)}`);
  if (unavailable) parts.push(unavailable);
  return `Proposta incompleta: ${parts.join('; ')}`;
}

// Proposta parcial so por item faltando pode ser escolhida manualmente como vencedora
// (decisao 2026-10-12); item extra/duplicado (dado inconsistente) nao.
function canPickExcludedAsWinner(entry: ExcludedComparisonResponse): boolean {
  if (entry.reason !== 'partial' || entry.unavailableItems.length > 0) return false;
  const partial = entry.partial;
  return !!partial && partial.extraItems.length === 0 && partial.duplicateItems.length === 0;
}

// Selo DG (informativo; nao entra em score/landed cost): itens que o fornecedor marcou como
// Dangerous Goods. dgItems ausente (historico persistido) ou vazio -> sem selo.
function DgSeal({ result }: { result: ComparisonResult }) {
  const dgItems = result.dgItems ?? [];
  if (dgItems.length === 0) return null;
  const names = dgItems.map((entry) => entry.productName || `Item ${entry.quoteRequestItemId}`).join(', ');
  return (
    <span
      className="badge badge--danger cmp-dg"
      data-testid="dg-seal"
      title={`Informado como DG pelo fornecedor: ${names}`}
    >
      DG · {dgItems.length}
    </span>
  );
}

// Toggles de critério: padrão só Preço; regra mín 1 / máx 2 selecionados. Cada
// selecionado entra com peso 1, os demais com peso 0 (os 4 sempre são enviados).
type Criterion = 'price' | 'payment' | 'incoterm' | 'quality';

const CRITERIA: { id: Criterion; label: string }[] = [
  { id: 'price', label: 'Preço' },
  { id: 'payment', label: 'Condição de pagamento' },
  { id: 'incoterm', label: 'Incoterm' },
  { id: 'quality', label: 'Qualidade' },
];

function computeWeights(criteria: Criterion[]): ComparisonWeights {
  return {
    priceWeight: criteria.includes('price') ? 1 : 0,
    paymentTermsWeight: criteria.includes('payment') ? 1 : 0,
    incotermWeight: criteria.includes('incoterm') ? 1 : 0,
    qualityWeight: criteria.includes('quality') ? 1 : 0,
  };
}

// Debounce ~350ms pro recálculo automático da comparação ao vivo.
const PREVIEW_DEBOUNCE_MS = 350;

// --- Restyle visual (só apresentação) das linhas-card do preview/by-pass ---

// Iniciais do avatar do card by-pass: 1ª letra das 2 primeiras palavras, ou as
// 2 primeiras letras quando o nome é uma única palavra.
function initialsOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

// Percentual da mini-bar de score (totalScore já é limitado a 0-100 pelo backend).
function scorePercent(total: number): number {
  if (typeof total !== 'number' || Number.isNaN(total)) return 0;
  return Math.min(100, Math.max(0, total));
}

export function ComparacaoTab({
  quoteRequestId,
  quoteRequestStatus,
  productName,
  requestCode,
  items = [],
  requestCurrency,
}: {
  quoteRequestId: number;
  quoteRequestStatus: 'open' | 'closed';
  productName: string | null;
  requestCode: string;
  // Itens e moeda da cotacao (para a visao "Preco por item"); opcionais para nao mudar quem so usa o Ranking.
  items?: ItemDaCotacao[];
  requestCurrency?: string;
}) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { user } = useAuth();
  const role = user?.role;
  const canCompare = role === 'admin' || role === 'comprador' || role === 'gestor';
  const canConclude = role === 'admin' || role === 'gestor';
  // Mesmos papeis da rota POST /quote-responses/:id/purchase-order.
  const canSendPo = role === 'admin' || role === 'comprador';

  const [criteria, setCriteria] = useState<Criterion[]>(['price']);
  // Visao do cartao: Ranking (padrao) ou matriz "Preco por item". Nao persiste.
  const [view, setView] = useState<'ranking' | 'item'>('ranking');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  const weights = computeWeights(criteria);
  const [debouncedWeights, setDebouncedWeights] = useState<ComparisonWeights>(weights);

  // Recalculo automatico ao vivo: a primeira busca acontece no mount (o
  // estado inicial já reflete os pesos default); mudanças de toggle depois
  // do mount entram no debounce de ~350ms antes de disparar o preview de novo.
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedWeights(computeWeights(criteria));
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [criteria]);

  const previewQuery = useQuery({
    queryKey: ['comparison-preview', quoteRequestId, debouncedWeights],
    queryFn: () => previewComparison(quoteRequestId, debouncedWeights),
    staleTime: 30_000,
  });

  function toggleCriterion(id: Criterion) {
    setCriteria((current) => {
      const isSelected = current.includes(id);
      if (isSelected) {
        if (current.length <= 1) {
          setFeedback({ kind: 'warn', text: 'Selecione ao menos 1 critério.' });
          return current;
        }
        return current.filter((c) => c !== id);
      }
      if (current.length >= 2) {
        setFeedback({ kind: 'warn', text: 'Selecione no máximo 2 critérios.' });
        return current;
      }
      return [...current, id];
    });
  }

  // Executa e persiste a comparação com os pesos atuais (cria QuoteComparison
  // de fato). Chamado só na ação (Enviar PO / Responder / Concluir) -- o
  // recálculo ao vivo usa somente o preview, que não persiste nada.
  async function persistBeforeAction(): Promise<boolean> {
    try {
      const data = await executeComparison(quoteRequestId, weights);
      await qc.invalidateQueries({ queryKey: ['comparison-preview', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['comparisons', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-request', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-responses'] });
      if (data.pendingApproval) {
        if (canConclude) {
          const approved = await confirm({
            title: 'Aprovar adjudicação',
            message: `A alçada de R$ ${formatNumber(data.thresholdValue!)} exige aprovação (limite excedido ou câmbio indisponível). Aprovar a proposta recomendada e continuar?`,
            confirmText: 'Aprovar e continuar',
          });
          if (!approved) return false;
          await approveAward(quoteRequestId, data.comparisonId);
          await qc.invalidateQueries({ queryKey: ['comparison-preview', quoteRequestId] });
          await qc.invalidateQueries({ queryKey: ['comparisons', quoteRequestId] });
          await qc.invalidateQueries({ queryKey: ['quote-responses'] });
          return true;
        }
        setFeedback({
          kind: 'warn',
          text: `Comparação registrada — a alçada de R$ ${formatNumber(data.thresholdValue!)} exige aprovação de gestor/admin (limite excedido ou câmbio indisponível).`,
        });
        return false;
      }
      return true;
    } catch (err) {
      setFeedback({ kind: 'err', text: messageOf(err) });
      return false;
    }
  }

  // Vencedor manual (override): permite escolher uma proposta diferente da
  // calculada pela comparação, exigindo motivo quando ela diverge.
  const [winnerTarget, setWinnerTarget] = useState<WinnerTarget | null>(null);
  const [winnerReason, setWinnerReason] = useState('');
  const [winnerModalError, setWinnerModalError] = useState<string | null>(null);

  const setWinnerMut = useMutation({
    mutationFn: (vars: { quoteResponseId: number; creditSupportRequestId?: number | null; reason: string | null }) =>
      setManualWinner(quoteRequestId, {
        quoteResponseId: vars.quoteResponseId,
        // PR4a: alternativa via parceiro -> envia a identidade composta; direta -> chave ausente.
        ...(vars.creditSupportRequestId ? { creditSupportRequestId: vars.creditSupportRequestId } : {}),
        reason: vars.reason,
      }),
    onSuccess: async () => {
      setFeedback({ kind: 'ok', text: 'Vencedora definida manualmente.' });
      closeWinnerModal();
      await qc.invalidateQueries({ queryKey: ['comparison-preview', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['comparisons', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-request', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-responses'] });
    },
    onError: (err) => setWinnerModalError(messageOf(err)),
  });

  function openWinnerModal(r: WinnerTarget) {
    setWinnerTarget(r);
    setWinnerReason('');
    setWinnerModalError(null);
  }

  function closeWinnerModal() {
    setWinnerTarget(null);
    setWinnerReason('');
    setWinnerModalError(null);
  }

  // F12: Concluir cotação (fechar).
  const closeMut = useMutation({
    mutationFn: (vars: { notifyLosers: boolean; review?: SupplierReviewInput | null }) =>
      closeQuoteRequest(quoteRequestId, { notifyLosers: vars.notifyLosers, review: vars.review }),
    onSuccess: async (_data, vars) => {
      setFeedback({
        kind: 'ok',
        text: vars.notifyLosers
          ? 'Cotação concluída. Fornecedores não selecionados foram avisados.'
          : 'Cotação concluída (fechada).',
      });
      closeReviewModal();
      await qc.invalidateQueries({ queryKey: ['comparisons', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-request', quoteRequestId] });
    },
    onError: (err) => setFeedback({ kind: 'err', text: messageOf(err) }),
  });

  const [replyTarget, setReplyTarget] = useState<ReplyTargetInfo | null>(null);
  const [notifyLosers, setNotifyLosers] = useState(false);
  const [priceRating, setPriceRating] = useState(0);
  const [leadTimeRating, setLeadTimeRating] = useState(0);
  const [qualityRating, setQualityRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<WinnerTarget | null>(null);
  const [replySubject, setReplySubject] = useState('');
  const [replyMessage, setReplyMessage] = useState('');
  const [replyPreviewData, setReplyPreviewData] = useState<QuoteResponseReplyPreview | null>(null);
  const [replyModalError, setReplyModalError] = useState<string | null>(null);

  const replyPreviewMutation = useMutation({
    mutationFn: (vars: { id: number; subject: string; message: string }) =>
      previewQuoteResponseReply(vars.id, { subject: vars.subject, message: vars.message }),
    onSuccess: (data) => {
      setReplyPreviewData(data);
      // O assunto padrao (igual ao do envio inicial da cotacao) vem do backend;
      // o que o usuario ja digitou nunca e' sobrescrito.
      setReplySubject((prev) => (prev.trim() ? prev : data.subject));
      setReplyModalError(null);
    },
    onError: (err) => setReplyModalError(messageOf(err)),
  });

  const replySendMutation = useMutation({
    mutationFn: () => {
      if (!replyTarget?.quoteResponseId) throw new Error('Proposta sem ID.');
      return replyToQuoteResponse(replyTarget.quoteResponseId, { subject: replySubject, message: replyMessage });
    },
    onSuccess: () => {
      setFeedback({
        kind: 'ok',
        text: 'E-mail enviado ao fornecedor. Após o retorno, clique em “Concluir cotação” para fechá-la.',
      });
      closeReplyModal();
    },
    onError: (err) => setReplyModalError(messageOf(err)),
  });

  function openReplyModal(r: ReplyTargetInfo) {
    if (!r.quoteResponseId) return;
    setReplyTarget(r);
    // Assunto padrao vem do backend (mesmo do envio inicial); ver onSuccess do preview.
    setReplySubject('');
    setReplyMessage('');
    setReplyPreviewData(null);
    setReplyModalError(null);
    replyPreviewMutation.mutate({ id: r.quoteResponseId, subject: '', message: '' });
  }

  function closeReplyModal() {
    setReplyTarget(null);
    setReplyPreviewData(null);
    setReplyModalError(null);
  }

  // Botao "Enviar Ordem de Compra" -- destacado na proposta vencedora (r.isWinner) e discreto,
  // com confirmacao, nas demais propostas diretas (parte dos itens fechada com outro fornecedor).
  // O modal (PDF, forwarder, mensagem) vive em PurchaseOrderModal.
  const [poTarget, setPoTarget] = useState<PurchaseOrderTarget | null>(null);
  const [poNonWinner, setPoNonWinner] = useState(false);

  function openPoModal(r: PurchaseOrderTarget, nonWinner = false) {
    if (!r.quoteResponseId) return;
    setPoNonWinner(nonWinner);
    setPoTarget(r);
  }

  // PO a uma proposta nao vencedora: nao regrava a comparacao nem mexe na vencedora.
  async function handleNonWinnerPo(r: PurchaseOrderTarget) {
    const name = r.supplier?.name ?? `Fornecedor #${r.supplierId}`;
    const ok = await confirm({
      title: 'Enviar Ordem de Compra para proposta não vencedora?',
      message: `${name} não é a vencedora desta cotação. Use quando parte dos itens for fechada com este fornecedor. A vencedora continua a mesma.`,
      confirmText: 'Continuar',
    });
    if (!ok) return;
    openPoModal(r, true);
  }

  function handlePoSent(target: PurchaseOrderTarget, conjunta?: PoConjuntaEnviada) {
    if (poNonWinner) {
      // Sem modal de avaliacao/conclusao: a cotacao segue com a vencedora atual.
      setFeedback({ kind: 'ok', text: 'Ordem de Compra enviada ao fornecedor (proposta não vencedora).' });
      setPoTarget(null);
      setPoNonWinner(false);
      return;
    }
    const toPartner = isViaPartner(target);
    setFeedback({
      kind: 'ok',
      text: conjunta
        ? `Ordem de Compra enviada ao fornecedor com ${conjunta.precoFechado} ${conjunta.precoFechado === 1 ? 'item' : 'itens'} de preço fechado.${
            conjunta.registro === 'pendente'
              ? ' O e-mail saiu, mas o registro de algum item no Forecast ficou pendente: confira o Relatório de compras.'
              : ''
          }`
        : toPartner
          ? 'Ordem de Compra enviada ao parceiro de crédito.'
          : 'Ordem de Compra enviada ao fornecedor.',
    });
    // O painel Credit Support mostra "PO enviada" (derivado do MailLog).
    if (toPartner) void qc.invalidateQueries({ queryKey: creditSupportQueryKey(quoteRequestId) });
    setReviewTarget(target);
    setReviewOpen(true);
    setPoTarget(null);
  }

  function closeReviewModal() {
    setReviewOpen(false);
    setReviewTarget(null);
    setPriceRating(0);
    setLeadTimeRating(0);
    setQualityRating(0);
    setReviewComment('');
    setNotifyLosers(false);
  }

  async function handleConcludeReview() {
    const ratingComplete = priceRating > 0 && leadTimeRating > 0 && qualityRating > 0;
    const review: SupplierReviewInput | null = reviewTarget && ratingComplete
      ? {
          supplierId: reviewTarget.supplierId,
          priceRating,
          leadTimeRating,
          qualityRating,
          comment: reviewComment.trim() || null,
        }
      : null;
    if (comparableCount < 2) {
      // Sem 2ª proposta COMPLETA não há comparação a persistir -- persistBeforeAction
      // sempre falharia no gate de "pelo menos duas propostas completas" do backend.
      const ok = await confirm({
        title: 'Concluir com uma só resposta?',
        message:
          excludedResponses.length > 0
            ? 'Esta cotação tem menos de duas propostas completas (as demais têm item indisponível ou estão incompletas e ficaram fora do ranking), então não há comparação. Tem certeza que deseja concluí-la?'
            : 'Esta cotação teve apenas uma resposta, então não há comparação. Tem certeza que deseja concluí-la?',
        confirmText: 'Concluir mesmo assim',
        cancelText: 'Voltar',
      });
      if (!ok) return;
      closeMut.mutate({ notifyLosers, review });
      return;
    }
    const msg = notifyLosers
      ? 'Concluir esta cotação? Ela será fechada e os fornecedores não selecionados receberão um e-mail.'
      : 'Concluir esta cotação? Ela será fechada.';
    if (await confirm(msg)) {
      // Escolha manual vigente: persistBeforeAction regravaria o isWinner pelo score e
      // desfaria a escolha; a vencedora ja esta gravada, entao so' fecha.
      if (manualWinner) {
        closeMut.mutate({ notifyLosers, review });
        return;
      }
      const ok = await persistBeforeAction();
      if (!ok) return;
      closeMut.mutate({ notifyLosers, review });
    }
  }

  // Botão só reage ao gate na tabela do preview (ao vivo, não persistido);
  // no histórico (comparações já persistidas) o clique abre o modal direto.
  async function handleRowReply(r: ReplyTargetInfo, gated: boolean) {
    if (!r.quoteResponseId) return;
    if (gated) {
      const ok = await persistBeforeAction();
      if (!ok) return;
    }
    openReplyModal(r);
  }

  async function handleRowSendPo(r: PurchaseOrderTarget, gated: boolean) {
    if (!r.quoteResponseId) return;
    if (gated) {
      const ok = await persistBeforeAction();
      if (!ok) return;
    }
    openPoModal(r);
  }

  // Linhas-card do ranking do PREVIEW (ao vivo). Vencedora = do score (gated: regrava antes de agir)
  // ou a escolha manual vigente (sem gate: executeComparison desfaria a escolha).
  function renderRankingCards(results: ComparisonResult[]) {
    return results.map((r, idx) => {
      const name = r.supplier?.name ?? `Fornecedor #${r.supplierId}`;
      const viaPartner = isViaPartner(r);
      // PR4a: na linha via parceiro o contato exibido e o do parceiro (quem respondeu).
      const contactSource = viaPartner ? r.partnerContact : r.contact;
      const qtyMismatches = quantityMismatchList(r);
      const percent = scorePercent(r.totalScore);
      // Chave composta: a direta e a via parceiro compartilham o mesmo quoteResponseId.
      const rowKey = candidateKey(r);
      return (
        <div
          key={rowKey}
          ref={(el) => {
            if (el) rowRefs.current.set(rowKey, el);
            else rowRefs.current.delete(rowKey);
          }}
          className={r.isWinner ? 'cmp-row cmp-rankgrid cmp-row--winner' : 'cmp-row cmp-rankgrid'}
        >
          <div className={r.isWinner ? 'cmp-rank cmp-rank--winner' : 'cmp-rank'}>{idx + 1}</div>
          <div className="cmp-row__supplier">
            <span className="cmp-row__name">{name}</span>
            <span className="cmp-row__badges">
              {viaPartner && (
                <span
                  className="badge badge--info"
                  data-testid="via-partner"
                  title="Alternativa de Credit Support: preço e prazo cotados pelo parceiro sobre a proposta deste fornecedor."
                >
                  via {r.creditPartner?.name ?? 'parceiro'} · Credit Support
                </span>
              )}
              {viaPartner && r.validityExpired && (
                <span className="badge badge--warning" data-testid="partner-validity-expired">
                  Validade do parceiro vencida
                </span>
              )}
              {r.isWinner && (
                <span className="badge badge--success cmp-winner-badge">
                  <Icon name="trophy" size={12} strokeWidth={2.2} />
                  {winnerBadgeLabel}
                </span>
              )}
              {qtyMismatches && (
                <InfoPopover
                  testId="qty-adjusted"
                  contentTestId="qty-adjusted-details"
                  label="Qtd divergente: ver itens com quantidade diferente da pedida"
                  trigger={
                    <>
                      <Icon name="alert-triangle" size={12} strokeWidth={2.4} />
                      Qtd divergente
                    </>
                  }
                >
                  <strong className="cmp-popover__titulo">
                    <Icon name="alert-triangle" size={14} strokeWidth={2.2} />
                    Quantidade divergente
                  </strong>
                  <ul className="cmp-popover__lista">
                    {qtyMismatches.map((m) => (
                      <li key={m.quoteRequestItemId}>
                        <strong>{m.productName || `Item ${m.quoteRequestItemId}`}</strong>: pedido{' '}
                        <span className="cmp-mono">{formatQty(m.requested)}</span>, cotado{' '}
                        <span className="cmp-mono">{formatQty(m.offered)}</span>
                      </li>
                    ))}
                  </ul>
                  <span className="cmp-popover__nota">O ranking usa o unitário × quantidade pedida.</span>
                </InfoPopover>
              )}
            </span>
            <ContactLine name={contactSource?.name} email={contactSource?.email} />
            <span className="cmp-row__contact">{formatOriginLine(r)}</span>
            <SupplierNotes notes={r.notes} testId="cmp-notes" />
            <DgSeal result={r} />
          </div>
          <div className="cmp-row__price">{formatNumber(r.offeredPrice)}</div>
          <div>
            <span className="chip chip--static cmp-incoterm">{r.offeredIncoterm}</span>
          </div>
          <div className="cmp-row__payment">{r.paymentTermsDays} dias</div>
          <div className="cmp-row__leadtime">{formatLeadTime(r.leadTimeDays)}</div>
          <div className="cmp-scorebar">
            <div className="cmp-scorebar__row">
              <span>Score</span>
              <strong>{formatNumber(r.totalScore, 1)}</strong>
            </div>
            <div className="cmp-scorebar__track">
              <div className="cmp-scorebar__fill" style={{ width: `${percent}%` }} />
            </div>
          </div>
          <div className={r.isWinner ? 'cmp-row__actions cmp-row__actions--stacked' : 'cmp-row__actions'}>
            {r.quoteResponseId ? (
              r.isWinner ? (
                viaPartner ? (
                  // PR4b: PO ao parceiro. Sem "Responder" (o e-mail iria ao fornecedor).
                  <button
                    type="button"
                    className="primary-button cmp-btn cmp-btn--primary cmp-btn--sm"
                    onClick={() => handleRowSendPo(r, !manualWinner)}
                    title={`Enviar Ordem de Compra ao parceiro ${r.creditPartner?.name ?? ''} (${r.partnerContact?.email ?? 'contato principal'})`}
                    data-testid="po-partner"
                  >
                    <Icon name="file-text" size={15} strokeWidth={1.9} />
                    Enviar Ordem de Compra
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="primary-button cmp-btn cmp-btn--primary cmp-btn--sm"
                      onClick={() => handleRowSendPo(r, !manualWinner)}
                      title={`Enviar Ordem de Compra para ${r.contact?.email ?? ''}`}
                    >
                      <Icon name="file-text" size={15} strokeWidth={1.9} />
                      Enviar Ordem de Compra
                    </button>
                    <button
                      type="button"
                      className="ghost-button cmp-btn cmp-btn--ghost cmp-btn--sm"
                      onClick={() => handleRowReply(r, !manualWinner)}
                      title={`Responder ${r.contact?.email ?? ''} para fechar o pedido`}
                    >
                      <Icon name="templates" size={15} strokeWidth={1.9} />
                      Responder
                    </button>
                  </>
                )
              ) : (
                <div className="cmp-row__secondary-actions">
                  {canCompare && (
                    <button
                      type="button"
                      className="link-button cmp-btn cmp-btn--link"
                      onClick={() => openWinnerModal(r)}
                    >
                      Definir como vencedora
                    </button>
                  )}
                  {canSendPo && !viaPartner && (
                    <button
                      type="button"
                      className="link-button cmp-btn cmp-btn--link cmp-btn--subtle"
                      onClick={() => void handleNonWinnerPo(r)}
                      data-testid="po-nonwinner"
                    >
                      Enviar Ordem de Compra
                    </button>
                  )}
                </div>
              )
            ) : (
              <span className="cmp-row__no-email" title="Sem proposta vinculada para responder.">
                Sem e-mail do fornecedor
              </span>
            )}
          </div>
        </div>
      );
    });
  }

  const replyTargetName = replyTarget
    ? replyTarget.supplier?.name ?? `Fornecedor #${replyTarget.supplierId}`
    : '';
  const winnerTargetName = winnerTarget
    ? `${winnerTarget.supplier?.name ?? `Fornecedor #${winnerTarget.supplierId}`}${
        isViaPartner(winnerTarget) ? ` via ${winnerTarget.creditPartner?.name ?? 'parceiro'}` : ''
      }`
    : '';
  const reviewTargetName = reviewTarget
    ? reviewTarget.supplier?.name ?? `Fornecedor #${reviewTarget.supplierId}`
    : '';
  const reviewRatingStarted = priceRating > 0 || leadTimeRating > 0 || qualityRating > 0;
  const reviewRatingComplete = priceRating > 0 && leadTimeRating > 0 && qualityRating > 0;

  // Tabela principal renderiza o PREVIEW (calculado ao vivo, não persistido),
  // não o histórico. A recomendada mantém suas ações, mas persistBeforeAction
  // exige aprovação explícita de gestor/admin antes de abrir PO/resposta.
  const previewResults = previewQuery.data?.results ?? [];
  const rankingCurrency = previewResults[0]?.currency ?? '';
  const rankingCurrencyLabel = rankingCurrency === 'USD' ? 'US$' : rankingCurrency === 'BRL' ? 'R$' : rankingCurrency;
  const basketLabel = `Total dos itens${rankingCurrencyLabel ? ` (${rankingCurrencyLabel})` : ''}`;
  const responseCount = previewQuery.data?.responseCount ?? 0;
  // Propostas com item "Temporarily unavailable" ficam FORA do ranking (backend).
  const excludedResponses = previewQuery.data?.excluded ?? [];
  // Candidatos que realmente entram no ranking (as excluidas nao contam). PR4a: o backend
  // devolve `candidateCount` (diretas + alternativas via parceiro); fallback = contrato antigo.
  const comparableCount = previewQuery.data?.candidateCount ?? (responseCount - excludedResponses.length);
  const previewPendingApproval = previewQuery.data?.pendingApproval ?? false;
  const previewWinnerId = previewQuery.data?.winnerQuoteResponseId ?? null;
  // PR4a: identidade composta (a direta e a via parceiro compartilham o quoteResponseId).
  const previewWinnerKey = `${previewWinnerId}:${previewQuery.data?.winnerCreditSupportRequestId ?? 0}`;
  // Escolha manual vigente (vencedora gravada via setManualWinner): a tela mostra ESSA vencedora,
  // esteja ela no ranking ou em "Fora do ranking". Gravada automatica => segue o score atual.
  const persistedWinner = previewQuery.data?.persistedWinner ?? null;
  const manualWinner = persistedWinner?.manual ? persistedWinner : null;
  const manualKey = manualWinner
    ? `${manualWinner.quoteResponseId}:${manualWinner.creditSupportRequestId ?? 0}`
    : null;
  const excludedWinner = manualKey
    ? excludedResponses.find((entry) => candidateKey(entry) === manualKey) ?? null
    : null;
  // Texto do selo da vencedora (o mesmo no Ranking e na matriz "Preco por item").
  const winnerBadgeLabel = manualWinner
    ? 'Vencedora (escolha manual)'
    : previewPendingApproval
      ? 'Recomendada · requer aprovação'
      : 'Vencedora';
  const rankedResults = previewResults.map((r) => ({
    ...r,
    isWinner: manualKey ? candidateKey(r) === manualKey : candidateKey(r) === previewWinnerKey,
  })).sort((a, b) => Number(b.isWinner) - Number(a.isWinner) || b.totalScore - a.totalScore || a.offeredPrice - b.offeredPrice);

  // A queryKey do preview inclui os pesos: ao trocar de criterio `previewQuery.data` fica undefined
  // durante o refetch. Sem este ref, a barra de visao (e a matriz) desmontariam e o resto do cartao
  // saltaria ~64 px sob o clique. O ref guarda o ultimo conteudo bom so para manter a barra/matriz
  // montadas; os estados carregando/erro/vazio continuam derivando de `previewQuery.data`.
  const hadResponsesRef = useRef<number | null>(null);
  const itemViewSnapshotRef = useRef<{
    rankedResults: typeof rankedResults;
    excludedResponses: typeof excludedResponses;
    excludedWinnerKey: string | null;
    winnerBadgeLabel: string;
  } | null>(null);
  if (previewQuery.data && responseCount > 0) {
    hadResponsesRef.current = quoteRequestId;
    itemViewSnapshotRef.current = {
      rankedResults,
      excludedResponses,
      excludedWinnerKey: excludedWinner ? candidateKey(excludedWinner) : null,
      winnerBadgeLabel,
    };
  }
  const showViewBar = previewQuery.data
    ? responseCount > 0
    : previewQuery.isLoading && hadResponsesRef.current === quoteRequestId;
  const itemViewProps = itemViewSnapshotRef.current;

  // Animação de reordenação (FLIP leve, CSS puro, sem lib): guarda a posição
  // (getBoundingClientRect) de cada linha por key estável e, quando a ordem
  // muda, aplica um transform inicial que anima até 0 via transition.
  // Desligado sob prefers-reduced-motion.
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const rankOrderKey = rankedResults.map((r) => candidateKey(r)).join('|');
  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current;
    const nextRects = new Map<string, DOMRect>();
    rowRefs.current.forEach((el, key) => nextRects.set(key, el.getBoundingClientRect()));
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!prefersReducedMotion) {
      nextRects.forEach((rect, key) => {
        const prev = prevRects.get(key);
        const el = rowRefs.current.get(key);
        if (prev && el) {
          const deltaY = prev.top - rect.top;
          if (deltaY !== 0) {
            el.style.transition = 'none';
            el.style.transform = `translateY(${deltaY}px)`;
            requestAnimationFrame(() => {
              el.style.transition = 'transform 320ms ease';
              el.style.transform = '';
            });
          }
        }
      });
    }
    prevRectsRef.current = nextRects;
  }, [rankOrderKey]);

  // Desfaz a escolha manual: regrava a vencedora pelo score dos criterios ATUAIS (mesmo
  // executeComparison das demais acoes, com o fluxo de alcada/aprovacao do persistBeforeAction).
  async function handleUseScoreWinner() {
    const ok = await confirm({
      title: 'Usar vencedora pelo score?',
      message: 'A escolha manual será descartada e a vencedora passa a ser a 1ª do ranking com os critérios atuais.',
      confirmText: 'Usar vencedora pelo score',
    });
    if (!ok) return;
    const persisted = await persistBeforeAction();
    if (!persisted) return;
    setFeedback({ kind: 'ok', text: 'Vencedora definida pelo score dos critérios atuais.' });
  }

  const [bypassPending, setBypassPending] = useState(false);

  // By-pass de 1 fornecedor: sem comparação, marca vencedor manualmente e
  // abre direto o modal de Ordem de Compra (sem motivo, sem persistir comparação).
  // PR4a: se o único candidato é via parceiro, marca a alternativa (identidade composta);
  // PR4b: o modal de PO abre com alvo parceiro.
  async function handleBypassSendPo() {
    const only = previewResults[0];
    if (!only?.quoteResponseId) return;
    setBypassPending(true);
    try {
      await setManualWinner(quoteRequestId, {
        quoteResponseId: only.quoteResponseId,
        ...(isViaPartner(only) ? { creditSupportRequestId: only.creditSupportRequestId ?? undefined } : {}),
      });
      await qc.invalidateQueries({ queryKey: ['comparison-preview', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-request', quoteRequestId] });
      await qc.invalidateQueries({ queryKey: ['quote-responses'] });
      openPoModal(only);
    } catch (err) {
      setFeedback({ kind: 'err', text: messageOf(err) });
    } finally {
      setBypassPending(false);
    }
  }

  // Botao do by-pass (1 proposta so): o mesmo no cartao do fornecedor e, se por algum motivo nao
  // houver resultado, em linha propria.
  const renderBypassButton = (only: ComparisonResult | undefined, bypassViaPartner: boolean) => (
    <button
      type="button"
      className="primary-button cmp-btn cmp-btn--primary"
      onClick={() => handleBypassSendPo()}
      disabled={bypassPending}
      title={
        bypassViaPartner
          ? `Enviar Ordem de Compra ao parceiro ${only?.creditPartner?.name ?? ''} (${only?.partnerContact?.email ?? 'contato principal'})`
          : undefined
      }
      data-testid={bypassViaPartner ? 'po-partner' : undefined}
    >
      <Icon name="file-text" size={16} strokeWidth={1.9} />
      {bypassPending ? 'Processando…' : 'Enviar Ordem de Compra'}
    </button>
  );

  const modalSubtitle = (
    <>
      <span className="cmp-codigo">{requestCode}</span> · {productName}
    </>
  );

  return (
    <div className="cmp-tab">
      {feedback && (
        <p
          className={feedback.kind === 'err' ? 'alert alert--error cmp-feedback' : 'alert alert--success cmp-feedback'}
          role={feedback.kind === 'err' ? 'alert' : 'status'}
        >
          {feedback.text}
        </p>
      )}

      <section className="cmp-card" aria-labelledby="cmp-title">
        <header className="cmp-head">
          <div className="cmp-head__info">
            <span className="cmp-eyebrow">SQ Química · Comparação</span>
            <h2 id="cmp-title" className="cmp-title">Comparação de fornecedores</h2>
            {productName && <span className="cmp-head__product">{productName}</span>}
          </div>
          <div className="cmp-head__aside">
            <span className="cmp-live" role="status">
              <span className="cmp-live__dot" aria-hidden="true" />
              {/* O leitor de tela le o texto inteiro (um no); o visual separa o numero em mono. */}
              <span className="sr-only">
                {responseCount} {responseCount === 1 ? 'resposta' : 'respostas'} · ao vivo
              </span>
              <span className="cmp-live__texto" aria-hidden="true">
                <span className="cmp-live__num">{responseCount}</span> {responseCount === 1 ? 'resposta' : 'respostas'} · ao vivo
              </span>
            </span>
            {canConclude && quoteRequestStatus === 'open' && (
              <button
                type="button"
                className="ghost-button cmp-btn cmp-btn--ghost"
                onClick={() => {
                  setReviewTarget(rankedResults.find((r) => r.isWinner) ?? excludedWinner ?? null);
                  setReviewOpen(true);
                }}
                title="Avalia a vencedora (opcional) e fecha a cotação."
              >
                Concluir cotação
              </button>
            )}
          </div>
        </header>

        {showViewBar && (
          <div className="cmp-visao">
            <div className="cmp-visao__seg" role="group" aria-label="Visão da comparação">
              <button
                type="button"
                className="cmp-visao__opcao"
                aria-pressed={view === 'ranking'}
                onClick={() => setView('ranking')}
              >
                <Icon name="trophy" size={16} strokeWidth={2} />
                Ranking
              </button>
              <button
                type="button"
                className="cmp-visao__opcao"
                aria-pressed={view === 'item'}
                onClick={() => setView('item')}
              >
                <Icon name="grid" size={16} strokeWidth={2} />
                Preço por item
              </button>
            </div>
            <span className="cmp-visao__dica">
              {view === 'ranking'
                ? 'Quem vence no total, pelos critérios escolhidos.'
                : 'Quanto cada fornecedor cobra por item, lado a lado.'}
            </span>
          </div>
        )}

        {view === 'ranking' && (
        <div className="cmp-criteria">
          <div className="cmp-criteria__head">
            <span className="cmp-criteria__label">Critérios de comparação</span>
            <span className="cmp-criteria__hint">Escolha até 2 — o ranking recalcula sozinho</span>
          </div>
          <div className="cmp-criteria__toggles" role="group" aria-label="Critérios de comparação">
            {CRITERIA.map((c) => {
              const isSelected = criteria.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="switch"
                  aria-checked={isSelected}
                  className={isSelected ? 'cmp-toggle cmp-toggle--active' : 'cmp-toggle'}
                  onClick={() => toggleCriterion(c.id)}
                  title={c.id === 'quality' ? 'Fornecedores sem avaliações prévias recebem nota 0 neste critério.' : undefined}
                >
                  {isSelected && <Icon name="check" size={14} strokeWidth={3} />}
                  {c.label}
                </button>
              );
            })}
          </div>
          <p className="cmp-criteria__note">
            Selecione de 1 a 2 critérios. A comparação recalcula automaticamente.
            {' '}Preço considera todos os itens e quantidades na moeda da proposta, sem conversão cambial, frete adicional ou impostos estimados.
          </p>
        </div>
        )}

        <div className="cmp-body">
        {previewQuery.isLoading && (
          <div className="cmp-carregando" role="status">
            <span className="cmp-carregando__spinner" aria-hidden="true" />
            <span>Calculando comparação…</span>
          </div>
        )}
        {previewQuery.isError && (
          <div
            role="alert"
            className="cmp-erro"
          >
            <span className="cmp-erro__corpo">
              <Icon name="alert-triangle" size={20} strokeWidth={1.9} />
              <span className="cmp-erro__texto">
                <strong>Não foi possível calcular a comparação.</strong>
                <span>{messageOf(previewQuery.error)}</span>
              </span>
            </span>
            <button
              type="button"
              className="ghost-button cmp-btn cmp-btn--ghost cmp-btn--sm"
              onClick={() => previewQuery.refetch()}
            >
              <Icon name="refresh" size={14} strokeWidth={2} />
              Tentar novamente
            </button>
          </div>
        )}

        {view === 'item' && showViewBar && itemViewProps && (
          <ComparacaoPorItem
            quoteRequestId={quoteRequestId}
            items={items}
            requestCurrency={requestCurrency}
            rankedResults={itemViewProps.rankedResults}
            excludedResponses={itemViewProps.excludedResponses}
            excludedWinnerKey={itemViewProps.excludedWinnerKey}
            winnerBadgeLabel={itemViewProps.winnerBadgeLabel}
          />
        )}

        {previewQuery.data && responseCount === 0 && (
          <div className="cmp-empty">
            <div className="cmp-empty__icon" aria-hidden="true">
              <Icon name="relatorios" size={30} strokeWidth={1.5} />
            </div>
            <div className="cmp-empty__text">
              <strong>Nenhuma resposta ainda</strong>
              <span>
                Assim que os fornecedores responderem pelo portal, o ranking aparece aqui e recalcula
                sozinho conforme os critérios.
              </span>
            </div>
          </div>
        )}

        {view === 'ranking' && previewQuery.data && responseCount > 0 && comparableCount === 0 && (
          <div className="cmp-bypass">
            <div className="cmp-bypass-alert" role="status">
              <div className="cmp-bypass-alert__icon" aria-hidden="true">
                <Icon name="alert-circle" size={22} strokeWidth={1.9} />
              </div>
              <div className="cmp-bypass-alert__text">
                <strong>Nenhuma proposta completa para comparar.</strong>
                <span>
                  Todas as propostas têm item indisponível ou estão incompletas e ficaram fora do ranking.
                </span>
              </div>
            </div>
          </div>
        )}

        {view === 'ranking' && previewQuery.data && comparableCount === 1 && (() => {
          const only = previewResults[0];
          const bypassName = only?.supplier?.name ?? (only ? `Fornecedor #${only.supplierId}` : '—');
          const bypassViaPartner = !!only && isViaPartner(only);
          const bypassContactSource = bypassViaPartner ? only?.partnerContact : only?.contact;
          return (
            <div className="cmp-bypass">
              <div className="cmp-bypass-alert" role="status">
                <div className="cmp-bypass-alert__icon" aria-hidden="true">
                  <Icon name="alert-circle" size={22} strokeWidth={1.9} />
                </div>
                <div className="cmp-bypass-alert__text">
                  <strong>
                    {excludedResponses.length > 0
                      ? 'Apenas uma proposta completa — sem comparação.'
                      : 'Apenas um fornecedor respondeu — sem comparação.'}
                  </strong>
                  <span>
                    {excludedResponses.length > 0
                      ? 'As demais propostas têm item indisponível ou estão incompletas e ficaram fora do ranking. '
                      : ''}
                    Não há como comparar sem uma segunda proposta. Você pode seguir com este
                    fornecedor enviando a Ordem de Compra diretamente.
                  </span>
                </div>
              </div>

              {only ? (
                <div className="cmp-bypass-supplier">
                  <div className="cmp-bypass-supplier__info">
                    <div className="cmp-bypass-supplier__avatar" aria-hidden="true">{initialsOf(bypassName)}</div>
                    <div className="cmp-bypass-supplier__name">
                      <strong>
                        {bypassName}
                        {bypassViaPartner && (
                          <>
                            {' '}
                            <span className="badge badge--info" data-testid="via-partner">
                              via {only.creditPartner?.name ?? 'parceiro'} · Credit Support
                            </span>
                          </>
                        )}
                      </strong>
                      <ContactLine name={bypassContactSource?.name} email={bypassContactSource?.email} />
                      <span className="cmp-row__contact">{formatOriginLine(only)}</span>
                      <DgSeal result={only} />
                    </div>
                  </div>
                  <div className="cmp-bypass-supplier__stats">
                    <div className="cmp-bypass-supplier__stat">
                      <span>{basketLabel}</span>
                      <strong className="cmp-bypass-supplier__valor">{formatNumber(only.offeredPrice)}</strong>
                    </div>
                    <div className="cmp-bypass-supplier__stat">
                      <span>Lead time</span>
                      <strong>{formatLeadTime(only.leadTimeDays)}</strong>
                    </div>
                    {renderBypassButton(only, bypassViaPartner)}
                  </div>
                </div>
              ) : (
                <div className="cmp-bypass-actions">{renderBypassButton(only, bypassViaPartner)}</div>
              )}
            </div>
          );
        })()}

        {view === 'ranking' && previewQuery.data && comparableCount >= 2 && (
          <>
            {previewPendingApproval && !manualWinner && (
              <p className="cmp-alcada" role="status">
                <Icon name="alert-triangle" size={18} strokeWidth={1.9} />
                <span>
                  A adjudicação exige aprovação de gestor/admin pela alçada de R$ <span className="cmp-mono">{formatNumber(previewQuery.data?.thresholdValue ?? null)}</span> ou pela ausência de câmbio para verificar esse limite. Essa verificação é separada do ranking dos itens.
                </span>
              </p>
            )}
            {manualWinner && canCompare && quoteRequestStatus === 'open' && (
              <div className="cmp-usar-score">
                <button
                  type="button"
                  className="ghost-button cmp-btn cmp-btn--ghost"
                  onClick={() => void handleUseScoreWinner()}
                  data-testid="use-score-winner"
                  title="Descarta a escolha manual e usa a 1ª do ranking com os critérios atuais."
                >
                  <Icon name="refresh" size={16} strokeWidth={1.9} />
                  Usar vencedora pelo score
                </button>
              </div>
            )}
            <div className="cmp-rankgrid cmp-rankgrid--head">
              <div>#</div>
              <div>Fornecedor</div>
              <div>{basketLabel}</div>
              <div>Incoterm</div>
              <div>Pagamento</div>
              <div>Lead time</div>
              <div>Score</div>
              <div></div>
            </div>
            <div className="cmp-rows">{renderRankingCards(rankedResults)}</div>
          </>
        )}

        {view === 'ranking' && previewQuery.data && excludedResponses.length > 0 && (
          <section className="cmp-excluded" aria-labelledby="cmp-excluded-title">
            <h3 id="cmp-excluded-title" className="cmp-excluded__titulo">
              Fora do ranking
            </h3>
            <ul className="cmp-excluded__lista">
              {excludedResponses.map((entry) => {
                const isExcludedWinner = entry === excludedWinner;
                const entryViaPartner = isViaPartner(entry);
                const entryTarget: PurchaseOrderTarget & ReplyTargetInfo = {
                  quoteResponseId: entry.quoteResponseId,
                  supplierId: entry.supplierId,
                  supplier: entry.supplier,
                  creditSupportRequestId: entry.creditSupportRequestId,
                  creditPartner: entry.creditPartner,
                };
                return (
                <li key={candidateKey(entry)} className="cmp-excluded__item">
                  <span className="cmp-excluded__texto">
                    <strong className="cmp-excluded__nome">
                      {entry.supplier.name || `Fornecedor #${entry.supplierId}`}
                    </strong>
                    {entryViaPartner && (
                      <>
                        {' '}
                        <span className="badge badge--info" data-testid="via-partner">
                          via {entry.creditPartner?.name ?? 'parceiro'}
                        </span>
                      </>
                    )}
                    {isExcludedWinner && (
                      <>
                        {' '}
                        <span className="badge badge--success cmp-winner-badge" data-testid="excluded-winner">
                          <Icon name="trophy" size={12} strokeWidth={2.2} />
                          Vencedora (escolha manual)
                        </span>
                      </>
                    )}
                    {' — '}
                    {excludedReasonText(entry)}
                  </span>
                  <span className="cmp-excluded__acoes">
                    {isExcludedWinner &&
                      (entryViaPartner ? (
                        <button
                          type="button"
                          className="primary-button cmp-btn cmp-btn--primary cmp-btn--sm"
                          onClick={() => handleRowSendPo(entryTarget, false)}
                          title={`Enviar Ordem de Compra ao parceiro ${entry.creditPartner?.name ?? ''}`}
                          data-testid="po-partner"
                        >
                          <Icon name="file-text" size={15} strokeWidth={1.9} />
                          Enviar Ordem de Compra
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="primary-button cmp-btn cmp-btn--primary cmp-btn--sm"
                            onClick={() => handleRowSendPo(entryTarget, false)}
                          >
                            <Icon name="file-text" size={15} strokeWidth={1.9} />
                            Enviar Ordem de Compra
                          </button>
                          <button
                            type="button"
                            className="ghost-button cmp-btn cmp-btn--ghost cmp-btn--sm"
                            onClick={() => handleRowReply(entryTarget, false)}
                          >
                            <Icon name="templates" size={15} strokeWidth={1.9} />
                            Responder
                          </button>
                        </>
                      ))}
                    {!isExcludedWinner && canCompare && canPickExcludedAsWinner(entry) && (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="link-button cmp-btn cmp-btn--link"
                          onClick={() =>
                            openWinnerModal({
                              quoteResponseId: entry.quoteResponseId,
                              supplierId: entry.supplierId,
                              supplier: entry.supplier,
                              creditSupportRequestId: entry.creditSupportRequestId,
                              creditPartner: entry.creditPartner,
                            })
                          }
                        >
                          Definir como vencedora mesmo assim
                        </button>
                      </>
                    )}
                    {!isExcludedWinner && !entryViaPartner && canSendPo && (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="link-button cmp-btn cmp-btn--link cmp-btn--subtle"
                          onClick={() => void handleNonWinnerPo(entryTarget)}
                          data-testid="po-nonwinner"
                        >
                          Enviar Ordem de Compra
                        </button>
                      </>
                    )}
                  </span>
                </li>
                );
              })}
            </ul>
          </section>
        )}
        </div>
      </section>

      <Modal
        isOpen={replyTarget !== null}
        onClose={closeReplyModal}
        size="wide"
        title={replyTarget ? `Responder ${replyTargetName}` : ''}
        subtitle={replyTarget ? modalSubtitle : undefined}
      >
        {replyTarget && (
          <>
            <div className="cmp-resposta">
              <div className="cmp-campo">
                <label className="field-label" htmlFor="replySubject">
                  Assunto
                </label>
                <input
                  id="replySubject"
                  className="input"
                  value={replySubject}
                  onChange={(e) => setReplySubject(e.target.value)}
                />
              </div>

              <div className="cmp-campo">
                <label className="field-label" htmlFor="replyMessage">
                  Mensagem
                </label>
                <textarea
                  id="replyMessage"
                  className="textarea"
                  rows={4}
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  placeholder="Opcional. Ex.: confirmando o fechamento do pedido. Aparece no corpo do e-mail."
                />
              </div>

              <div>
                <button
                  type="button"
                  className="ghost-button cmp-btn cmp-btn--ghost cmp-btn--sm"
                  disabled={replyPreviewMutation.isPending}
                  onClick={() =>
                    replyTarget.quoteResponseId &&
                    replyPreviewMutation.mutate({
                      id: replyTarget.quoteResponseId,
                      subject: replySubject,
                      message: replyMessage,
                    })
                  }
                >
                  <Icon name="refresh" size={14} strokeWidth={2} />
                  {replyPreviewMutation.isPending ? 'Atualizando…' : 'Atualizar preview'}
                </button>
              </div>

              <div className="cmp-resposta__previa-cab">
                <h3 className="cmp-resposta__previa-titulo">Preview do e-mail</h3>
                {replyPreviewData ? (
                  <>
                    <p className="cmp-resposta__linha">
                      Para: <strong>{replyPreviewData.to}</strong>
                      {replyPreviewData.cc.length > 0 && <> · CC: {replyPreviewData.cc.join(', ')}</>}
                    </p>
                    <p className="cmp-resposta__linha">
                      Assunto: <strong>{replyPreviewData.subject}</strong>
                    </p>
                  </>
                ) : (
                  <p className="cmp-resposta__linha">
                    {replyPreviewMutation.isPending ? 'Carregando preview…' : 'Sem preview ainda.'}
                  </p>
                )}
              </div>
              {replyPreviewData && (
                <iframe
                  sandbox=""
                  key={replyPreviewData.html.length}
                  title="preview-reply-email"
                  className="preview-frame cmp-resposta__previa"
                  srcDoc={replyPreviewData.html}
                />
              )}

              {replyModalError && (
                <p className="alert alert--error" role="alert">{replyModalError}</p>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="ghost-button" onClick={closeReplyModal}>
                Cancelar
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={replySendMutation.isPending || !replySubject.trim()}
                onClick={() => replySendMutation.mutate()}
              >
                <Icon name="templates" size={16} strokeWidth={1.9} />
                {replySendMutation.isPending ? 'Enviando…' : 'Enviar e-mail'}
              </button>
            </div>
          </>
        )}
      </Modal>

      {poTarget && (
        <PurchaseOrderModal
          key={candidateKey(poTarget)}
          target={poTarget}
          requestCode={requestCode}
          productName={productName}
          onClose={() => setPoTarget(null)}
          onSent={handlePoSent}
          nonWinner={poNonWinner}
        />
      )}

      {winnerTarget && (
        <Modal
          isOpen
          onClose={closeWinnerModal}
          title={`Definir ${winnerTargetName} como vencedora`}
          subtitle={modalSubtitle}
        >
          <div className="cmp-vencedora">
            <div className="cmp-campo">
              <label className="field-label" htmlFor="winnerReason">
                Motivo
              </label>
              <textarea
                id="winnerReason"
                className="textarea"
                rows={4}
                value={winnerReason}
                onChange={(e) => setWinnerReason(e.target.value)}
                placeholder="Obrigatório se esta proposta divergir da vencedora calculada pela comparação."
              />
            </div>

            {winnerModalError && (
              <p className="alert alert--error" role="alert">{winnerModalError}</p>
            )}
          </div>

          <div className="modal-actions">
            <button type="button" className="ghost-button" onClick={closeWinnerModal}>
              Cancelar
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={setWinnerMut.isPending || !winnerTarget.quoteResponseId}
              onClick={() =>
                winnerTarget.quoteResponseId &&
                setWinnerMut.mutate({
                  quoteResponseId: winnerTarget.quoteResponseId,
                  creditSupportRequestId: winnerTarget.creditSupportRequestId ?? null,
                  reason: winnerReason.trim() || null,
                })
              }
            >
              <Icon name="trophy" size={16} strokeWidth={1.9} />
              {setWinnerMut.isPending ? 'Salvando…' : 'Definir como vencedora'}
            </button>
          </div>
        </Modal>
      )}

      <Modal
        isOpen={reviewOpen}
        onClose={closeReviewModal}
        title={reviewTarget ? `Avaliar ${reviewTargetName}` : 'Concluir cotação'}
        subtitle={modalSubtitle}
      >
        <div className="cmp-avaliar">
          {reviewTarget && (
            <div className="cmp-review">
              <div className="cmp-review__hint">Avaliação (opcional)</div>
              <div className="cmp-review__grid">
                <span>Preço</span>
                <StarRating value={priceRating} onChange={setPriceRating} label="Preço" />
                <span>Prazo</span>
                <StarRating value={leadTimeRating} onChange={setLeadTimeRating} label="Prazo" />
                <span>Qualidade</span>
                <StarRating value={qualityRating} onChange={setQualityRating} label="Qualidade" />
              </div>
              <textarea
                className="textarea cmp-review__comment"
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Comentário (opcional)"
                rows={2}
              />
              {reviewRatingStarted && !reviewRatingComplete && (
                <div
                  role="alert"
                  className="cmp-review__warn"
                >
                  <Icon name="alert-triangle" size={14} strokeWidth={2} />
                  Dê nota nas três dimensões ou deixe todas em branco.
                </div>
              )}
            </div>
          )}

          <label className="cmp-review__notify">
            <input
              type="checkbox"
              checked={notifyLosers}
              onChange={(e) => setNotifyLosers(e.target.checked)}
            />
            Avisar não selecionados
          </label>
        </div>

        <div className="modal-actions">
          <button type="button" className="ghost-button" onClick={closeReviewModal}>
            Cancelar
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={handleConcludeReview}
            disabled={closeMut.isPending || (reviewRatingStarted && !reviewRatingComplete)}
            title="Fecha a cotação (ação separada da comparação)."
          >
            {closeMut.isPending ? 'Concluindo…' : 'Concluir cotação'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
