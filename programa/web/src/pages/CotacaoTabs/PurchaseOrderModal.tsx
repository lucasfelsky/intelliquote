import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  messageOf,
  type ComparisonResult,
} from '@/services/quoteResponses';
import {
  forecastPoDiretaErrorMessage,
  forecastPoDiretaKeys,
  getForecastPoConjuntaDaProposta,
  novaChaveDeEnvio,
  PO_ITENS_MAX,
  postForecastPoPrecoFechado,
  precisaDeChaveNova,
  type ForecastPoCotado,
  type ForecastPoDiretaEnviada,
} from '@/services/forecastPoDireta';
import { lerQuantidadePo } from '@/pages/Forecast/ForecastPoDiretaModal';
import { avisosDeDivergencia } from '@/pages/Forecast/ForecastPoDiretaCotados';
import PurchaseOrderPrecoFechado, { quantidadeInicialDoFixo } from './PurchaseOrderPrecoFechado';
import {
  getPartnerPurchaseOrderRecipients,
  getPurchaseOrderRecipients,
  sendPurchaseOrder,
  sendPurchaseOrderToPartner,
} from '@/services/dispatch';
import {
  formatForwarderInfo,
  forwarderOptionLabel,
  forwarderOptionTitle,
  listForwarders,
} from '@/services/forwarders';
import { Modal } from '@/components/Modal';
import { Icon } from '@/components/icons';
import { useConfirm } from '@/components/useConfirm';
import { useSoltarArquivo } from '@/components/useSoltarArquivo';
import { AnexosPdfDaPo, corpoDosAnexosDaPo, type AnexoPdfDaPo } from '@/components/AnexosPdfDaPo';

// Mesmo limite do Zod do backend (quotePurchaseOrderSchema.forwarderInfo).
const MAX_FORWARDER_INFO_LENGTH = 2000;

function formatRecipient(contact: { name: string; email: string }): string {
  return contact.name.trim() ? `${contact.name} <${contact.email}>` : contact.email;
}

// Campos do candidato que o modal realmente le (linha do ranking OU entrada de "Fora do ranking").
export type PurchaseOrderTarget = Pick<
  ComparisonResult,
  'quoteResponseId' | 'supplierId' | 'supplier' | 'creditSupportRequestId' | 'creditPartner' | 'partnerContact'
> &
  // Moeda e incoterm da proposta: so para o aviso de divergencia com os itens de preco fechado (opcionais).
  Partial<Pick<ComparisonResult, 'currency' | 'offeredIncoterm'>>;

/** Resultado do envio conjunto (itens de preco fechado junto com a proposta): a Comparacao so usa para o texto do aviso. */
export interface PoConjuntaEnviada {
  /** Quantos itens de preco fechado foram na PO. */
  precoFechado: number;
  /** `pendente` = o e-mail saiu, mas o registro de algum item no Forecast ficou pendente. */
  registro: 'ok' | 'pendente';
}

interface PurchaseOrderModalProps {
  target: PurchaseOrderTarget;
  requestCode: string;
  productName: string | null;
  onClose: () => void;
  // 2o argumento so no envio conjunto; o envio comum chama `onSent(target)` como sempre.
  onSent: (target: PurchaseOrderTarget, conjunta?: PoConjuntaEnviada) => void;
  // PO a uma proposta que nao e a vencedora (o usuario ja confirmou no ComparacaoTab).
  nonWinner?: boolean;
}

// Modal "Enviar Ordem de Compra" -- da proposta vencedora (r.isWinner) ou, apos confirmacao,
// de qualquer proposta direta (nonWinner). Anexo = upload de 1 a 5 PDFs em base64 (10 MB no total;
// so'-envio, sem storage duravel). Forwarder = texto editavel que o seletor PREENCHE a partir do cadastro
// (o e-mail leva so' o texto; forwarderId e' enviado apenas para rastreio).
// O estado nasce a cada abertura (o pai usa key={quoteResponseId}).
export function PurchaseOrderModal({
  target,
  requestCode,
  productName,
  onClose,
  onSent,
  nonWinner = false,
}: PurchaseOrderModalProps) {
  const [poSubject, setPoSubject] = useState(`Purchase Order - ${productName || 'SQ Quimica'}`);
  const [poForwarderInfo, setPoForwarderInfo] = useState('');
  const [poMessage, setPoMessage] = useState('');
  const [anexos, setAnexos] = useState<AnexoPdfDaPo[]>([]);
  const [poModalError, setPoModalError] = useState<string | null>(null);
  const [forwarderId, setForwarderId] = useState<number | null>(null);
  const confirm = useConfirm();
  const viaPartner = (target.creditSupportRequestId ?? 0) > 0;
  const supplierName = target.supplier?.name ?? `Fornecedor #${target.supplierId}`;

  const qc = useQueryClient();
  const forwardersQuery = useQuery({
    queryKey: ['forwarders', { active: true }],
    queryFn: () => listForwarders({ active: true }),
  });
  const forwarders = forwardersQuery.data ?? [];

  // PO conjunta pelo caminho inverso: so na vencedora direta. A consulta so esconde o bloco quando falha (404 de backend antigo,
  // rede): o envio comum nunca depende dela. Sempre fresca.
  const quoteResponseId = target.quoteResponseId ?? 0;
  const conjuntaQuery = useQuery({
    queryKey: forecastPoDiretaKeys.daProposta(quoteResponseId),
    queryFn: () => getForecastPoConjuntaDaProposta(quoteResponseId),
    enabled: !viaPartner && !nonWinner && quoteResponseId > 0,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  });
  const conjunta = conjuntaQuery.data?.disponivel ? conjuntaQuery.data : null;
  const [fixosMarcados, setFixosMarcados] = useState<ReadonlySet<number>>(() => new Set());
  const [fixosQuantidades, setFixosQuantidades] = useState<Record<number, string>>({});
  // So vale o marcado que ainda e elegivel na lista atual (o servidor revalida tudo no envio).
  const fixosDoEnvio = (conjunta?.fixos ?? []).filter((f) => f.elegivel && fixosMarcados.has(f.productId));
  const quantidadesDosFixos: Record<number, string> = Object.fromEntries(
    (conjunta?.fixos ?? []).map((f) => [f.productId, fixosQuantidades[f.productId] ?? quantidadeInicialDoFixo(f.referenciaKg)]),
  );
  const leituras = fixosDoEnvio.map((f) => ({ fixo: f, lida: lerQuantidadePo(quantidadesDosFixos[f.productId] ?? '') }));
  const quantidadesValidas = leituras.every((l) => l.lida.ok);
  // O grupo da cotacao tambem conta no limite de itens da PO.
  const vagas = Math.max(0, PO_ITENS_MAX - (conjunta?.cotados.length ?? 0) - fixosDoEnvio.length);
  const avisosDosFixos =
    fixosDoEnvio.length > 0
      ? avisosDeDivergencia(
          fixosDoEnvio.map((f) => ({ moeda: f.moeda, incoterm: f.incoterm })),
          // A proposta (moeda/incoterm dela) entra na comparacao no lugar do "cotado" do modal do Forecast.
          [{ moeda: target.currency ?? null, incoterm: target.offeredIncoterm ?? null } as unknown as ForecastPoCotado],
        )
      : [];
  // Uma chave por TENTATIVA do envio conjunto: repetir a mesma (rede caiu, duplo clique) nunca envia duas vezes.
  const chaveRef = useRef(novaChaveDeEnvio());
  function alternarFixo(productId: number) {
    setFixosMarcados((atual) => {
      const novo = new Set(atual);
      if (novo.has(productId)) novo.delete(productId);
      else novo.add(productId);
      return novo;
    });
  }

  // Lista informativa de quem recebe a PO (Para/Cc); o backend resolve os mesmos destinatarios
  // sozinho no envio, entao um erro aqui NAO bloqueia o botao.
  const recipientsId = viaPartner ? (target.creditSupportRequestId ?? 0) : (target.quoteResponseId ?? 0);
  const recipientsQuery = useQuery({
    queryKey: ['purchase-order-recipients', viaPartner ? 'partner' : 'supplier', recipientsId],
    queryFn: () =>
      viaPartner
        ? getPartnerPurchaseOrderRecipients(recipientsId)
        : getPurchaseOrderRecipients(recipientsId),
    enabled: recipientsId > 0,
    retry: false,
  });
  const recipients = recipientsQuery.data;

  // Ultimo texto escrito pelo seletor: enquanto o textarea ainda for igual a ele, trocar de
  // forwarder sobrescreve sem perguntar. userTouched impede a pre-selecao de pisar no que o
  // usuario ja digitou/escolheu antes da lista chegar.
  const lastAutoTextRef = useRef('');
  const userTouchedRef = useRef(false);
  const initialAppliedRef = useRef(false);

  useEffect(() => {
    if (!forwardersQuery.data || initialAppliedRef.current) return;
    initialAppliedRef.current = true;
    if (userTouchedRef.current) return;
    const preferred = forwardersQuery.data.find((item) => item.isDefault && item.isActive);
    if (!preferred) return;
    const text = formatForwarderInfo(preferred);
    lastAutoTextRef.current = text;
    setForwarderId(preferred.id);
    setPoForwarderInfo(text);
  }, [forwardersQuery.data]);

  async function handleForwarderSelect(rawValue: string) {
    userTouchedRef.current = true;
    if (rawValue === '') {
      // "Digitar manualmente" nunca apaga o texto; so' deixa de rastrear o cadastro.
      setForwarderId(null);
      return;
    }
    const chosen = forwarders.find((item) => item.id === Number(rawValue));
    if (!chosen) return;
    const untouched =
      poForwarderInfo.trim() === '' || poForwarderInfo === lastAutoTextRef.current;
    if (!untouched) {
      const ok = await confirm({
        title: 'Substituir contato do forwarder?',
        message: `O texto editado será substituído pelo cadastro de ${chosen.companyName}.`,
        confirmText: 'Substituir',
      });
      if (!ok) return;
    }
    const text = formatForwarderInfo(chosen);
    lastAutoTextRef.current = text;
    setForwarderId(chosen.id);
    setPoForwarderInfo(text);
  }

  const forwarderInfoLength = poForwarderInfo.trim().length;
  const forwarderInfoTooLong = forwarderInfoLength > MAX_FORWARDER_INFO_LENGTH;

  // `viaConjunta` = ha item de preco fechado marcado: o envio sai pela PO conjunta do Forecast (o backend revalida tudo).
  // Sem nada marcado o envio e o de sempre (rota da proposta, corpo identico).
  const poSendMutation = useMutation({
    mutationFn: async (viaConjunta: boolean): Promise<ForecastPoDiretaEnviada | null> => {
      const payload = {
        subject: poSubject,
        message: poMessage,
        forwarderInfo: poForwarderInfo,
        ...(forwarderId !== null ? { forwarderId } : {}),
        ...corpoDosAnexosDaPo(anexos),
      };
      if (viaConjunta) {
        if (!conjunta || conjunta.snapshotId === null) throw new Error('Consulta da PO conjunta indisponível.');
        if (!quantidadesValidas) throw new Error('Corrija as quantidades.');
        // Quantidade e preco dos itens da COTACAO nunca viajam (so produto + proposta); o preco dos fixos sai do cadastro no backend.
        return postForecastPoPrecoFechado(conjunta.snapshotId, {
          itens: leituras.map(({ fixo, lida }) => ({ productId: fixo.productId, quantidadeKg: lida.ok ? lida.valor : 0 })),
          cotados: conjunta.cotados.map((c) => ({ productId: c.productId, quoteResponseId: c.quoteResponseId })),
          chaveEnvio: chaveRef.current,
          ...payload,
        });
      }
      // PR4b: vencedora via parceiro -> a PO vai ao parceiro (rota do encaminhamento).
      if (viaPartner && target.creditSupportRequestId) {
        await sendPurchaseOrderToPartner(target.creditSupportRequestId, payload);
        return null;
      }
      if (!target.quoteResponseId) throw new Error('Proposta sem ID.');
      await sendPurchaseOrder(target.quoteResponseId, nonWinner ? { ...payload, nonWinner: true } : payload);
      return null;
    },
    onSuccess: (resultado) => {
      if (!resultado) {
        onSent(target);
        return;
      }
      // A cotacao passou a "PO enviada" e os itens do Forecast mudaram de status: as telas dependentes recarregam.
      void qc.invalidateQueries({ queryKey: ['quote-requests'] });
      for (const id of new Set((resultado.cotados ?? []).map((c) => c.quoteRequestId))) {
        void qc.invalidateQueries({ queryKey: ['quote-request', id] });
      }
      void qc.invalidateQueries({ queryKey: ['forecast', 'decisoes'] });
      void qc.invalidateQueries({ queryKey: forecastPoDiretaKeys.cotadosTodos });
      void qc.invalidateQueries({ queryKey: forecastPoDiretaKeys.daProposta(quoteResponseId) });
      onSent(target, { precoFechado: resultado.itens.length, registro: resultado.registro });
    },
    onError: (err, viaConjunta) => {
      if (!viaConjunta) {
        setPoModalError(messageOf(err));
        return;
      }
      // Servidor respondeu e a PO nao ficou valendo (400/409/502): a proxima tentativa e outro envio (chave nova). Rede ou 500: a PO
      // pode ter saido, entao a chave fica para o servidor reconhecer a repeticao.
      if (precisaDeChaveNova(err)) chaveRef.current = novaChaveDeEnvio();
      setPoModalError(forecastPoDiretaErrorMessage(err));
    },
  });

  // Queda ERRADA (fora do campo de anexo) nao pode abrir o PDF no navegador e tirar a pessoa do formulario: so o recipiente.
  const { recipiente } = useSoltarArquivo(() => undefined);

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="wide"
      title={
        viaPartner
          ? `Enviar Ordem de Compra ao parceiro ${target.creditPartner?.name ?? 'de crédito'} — fornecedor ${supplierName}`
          : `Enviar Ordem de Compra — ${supplierName}`
      }
      subtitle={
        <>
          <span className="cmp-codigo">{requestCode}</span> · {productName}
        </>
      }
    >
      <div className="cmp-po" {...recipiente}>
        {nonWinner && (
          <p className="cmp-po-aviso cmp-po-aviso--atencao cmp-po-nonwinner-notice" data-testid="po-nonwinner-notice">
            <Icon name="alert-triangle" size={16} strokeWidth={1.9} />
            <span>Esta proposta não é a vencedora da cotação. A vencedora continua a mesma.</span>
          </p>
        )}
        {viaPartner && (
          <p className="cmp-po-aviso cmp-po-aviso--info" data-testid="po-partner-notice" role="status">
            <Icon name="info" size={16} strokeWidth={1.9} />
            <span>O fornecedor de origem não é copiado.</span>
          </p>
        )}
        <div data-testid="po-recipients" className="cmp-po__destinatarios">
          {recipientsQuery.isLoading && <p className="cmp-po__destinatarios-estado">Carregando destinatários…</p>}
          {recipientsQuery.isError && (
            <p
              role="alert"
              className="cmp-po__destinatarios-erro"
            >
              <Icon name="alert-triangle" size={18} strokeWidth={1.9} />
              <span>Não foi possível carregar os destinatários: {messageOf(recipientsQuery.error)}</span>
            </p>
          )}
          {recipients && (
            <div className="cmp-po__destinatarios-caixa">
              <p className="cmp-po__linha">
                <strong>Para:</strong> {formatRecipient(recipients.to)}
              </p>
              {recipients.contactCc.length > 0 && (
                <p className="cmp-po__linha">
                  <strong>Cc:</strong>{' '}
                  {recipients.contactCc.map(formatRecipient).join(', ')}
                </p>
              )}
              {recipients.comexCc.length > 0 && (
                <p className="cmp-po__linha cmp-po__linha--suave">
                  Equipe COMEX em cópia ({recipients.comexCc.length}).
                </p>
              )}
              {!recipients.to.name.trim() && (
                <p className="cmp-po__linha cmp-po__linha--suave">Contato sem nome: aparece só o e-mail.</p>
              )}
            </div>
          )}
        </div>

        {conjuntaQuery.data && (
          <PurchaseOrderPrecoFechado
            dados={conjuntaQuery.data}
            marcados={fixosMarcados}
            quantidades={quantidadesDosFixos}
            onAlternar={alternarFixo}
            onQuantidade={(productId, texto) => setFixosQuantidades((q) => ({ ...q, [productId]: texto }))}
            desabilitado={poSendMutation.isPending}
            vagas={vagas}
            avisos={avisosDosFixos}
          />
        )}

        <div className="cmp-campo">
          <label className="field-label" htmlFor="poSubject">
            Assunto
          </label>
          <input
            id="poSubject"
            className="input"
            value={poSubject}
            onChange={(e) => setPoSubject(e.target.value)}
          />
        </div>

        <AnexosPdfDaPo anexos={anexos} onChange={setAnexos} onErro={setPoModalError} desabilitado={poSendMutation.isPending} />

        <div className="cmp-campo">
          <label className="field-label" htmlFor="poForwarderSelect">
            Forwarder
          </label>
          <select
            id="poForwarderSelect"
            className="input"
            value={forwarderId === null ? '' : String(forwarderId)}
            disabled={forwardersQuery.isError}
            onChange={(e) => void handleForwarderSelect(e.target.value)}
          >
            <option value="">Digitar manualmente</option>
            {forwarders.map((item) => (
              <option key={item.id} value={item.id} title={forwarderOptionTitle(item)}>
                {forwarderOptionLabel(item)}
              </option>
            ))}
          </select>
          {forwardersQuery.isError && (
            <p className="cmp-po__dica">
              Não foi possível carregar os forwarders; digite o contato abaixo.
            </p>
          )}
          {forwardersQuery.isSuccess && forwarders.length === 0 && (
            <p className="cmp-po__dica">
              Nenhum forwarder cadastrado. Cadastre em{' '}
              <a href="/forwarders" target="_blank" rel="noreferrer">
                Forwarders
              </a>
              .
            </p>
          )}
        </div>

        <div className="cmp-campo">
          <label className="field-label" htmlFor="poForwarderInfo">
            Contato do despachante (forwarder)
          </label>
          <textarea
            id="poForwarderInfo"
            className="textarea"
            // Empresa + endereço + 1–2 contatos ocupam ~6 linhas; com 3 o texto preenchido ficava cortado.
            rows={Math.min(10, Math.max(4, poForwarderInfo.split('\n').length + 1))}
            value={poForwarderInfo}
            onChange={(e) => {
              userTouchedRef.current = true;
              setPoForwarderInfo(e.target.value);
            }}
            placeholder="Nome, e-mail e telefone do despachante responsável pelo embarque."
          />
          <p className={forwarderInfoTooLong ? 'cmp-po__contador cmp-po__contador--excedido' : 'cmp-po__contador'}>
            {forwarderInfoLength}/{MAX_FORWARDER_INFO_LENGTH}
          </p>
        </div>

        <div className="cmp-campo">
          <label className="field-label" htmlFor="poMessage">
            Mensagem
          </label>
          <textarea
            id="poMessage"
            className="textarea"
            rows={3}
            value={poMessage}
            onChange={(e) => setPoMessage(e.target.value)}
            placeholder="Opcional. Aparece logo após a saudação, no topo do e-mail."
          />
          <p className="cmp-po__dica">
            Assinatura: definida em{' '}
            <a href="/minha-conta" target="_blank" rel="noreferrer">
              Minha conta
            </a>
            .
          </p>
        </div>

        {poModalError && (
          <p
            role="alert"
            className="cmp-po-aviso cmp-po-aviso--erro cmp-po__erro"
          >
            <Icon name="alert-circle" size={16} strokeWidth={1.9} />
            <span>{poModalError}</span>
          </p>
        )}
      </div>

      <div className="modal-actions">
        <button type="button" className="ghost-button" onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={
            poSendMutation.isPending ||
            !poSubject.trim() ||
            anexos.length === 0 ||
            !poForwarderInfo.trim() ||
            forwarderInfoTooLong ||
            !quantidadesValidas
          }
          onClick={() => poSendMutation.mutate(fixosDoEnvio.length > 0)}
        >
          <Icon name="file-text" size={16} strokeWidth={1.9} />
          {poSendMutation.isPending ? 'Enviando…' : 'Enviar Ordem de Compra'}
        </button>
      </div>
    </Modal>
  );
}
