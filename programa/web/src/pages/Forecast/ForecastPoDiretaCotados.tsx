import { Icon } from '@/components/icons';
import type { ForecastPoCotado } from '@/services/forecastPoDireta';
import { moedaBr } from '@/services/forecastPrecoFechado';
import { kgBr } from './forecastPainel';

// Bloco "Incluir item cotado do mesmo fornecedor" do modal da PO direta (PO conjunta): itens cotados da quinzena cuja proposta
// VENCEDORA e do mesmo fornecedor dos itens de preco fechado. A quantidade e o preco da proposta aparecem so para conferencia
// (nao ha campo editavel e nada disso viaja no envio: so o produto e a proposta). Item que nao pode entrar fica desabilitado com
// o motivo. O item cotado segue a regra da cotacao: fica como "PO enviada" e NAO soma na Qtd. final.
// A PO e da PROPOSTA inteira: itens da mesma cotacao formam UM grupo (marcar um marca todos; desmarcar desmarca todos), e o limite
// de itens conta o grupo inteiro. Itens da cotacao em OUTRA quinzena tambem ficam como "PO enviada": so avisamos.

const unidadeDe = (c: ForecastPoCotado): string => (c.unidade ?? '').trim().toUpperCase() || 'KG';

/** `true` quando a quantidade da proposta esta em kg (so assim entra no total estimado em moeda por kg). */
export const cotadoEmKg = (c: ForecastPoCotado): boolean => unidadeDe(c) === 'KG';

/** Os itens elegiveis da MESMA cotacao de `productId` (inclui ele): marcar/desmarcar age sobre o grupo todo. Vazio se nao elegivel. */
export function grupoDoCotado(cotados: readonly ForecastPoCotado[], productId: number): ForecastPoCotado[] {
  const alvo = cotados.find((c) => c.productId === productId);
  if (!alvo || !alvo.elegivel) return [];
  return cotados.filter((c) => c.elegivel && c.quoteRequestId === alvo.quoteRequestId);
}

/**
 * Avisos de moeda/incoterm diferentes entre os itens de preco fechado e os cotados escolhidos. So AVISO (o PDF da PO e do usuario):
 * nada bloqueia. Sem item cotado marcado nao ha o que comparar.
 */
export function avisosDeDivergencia(
  fixos: ReadonlyArray<{ moeda: string | null | undefined; incoterm: string | null | undefined }>,
  cotados: readonly ForecastPoCotado[],
): string[] {
  if (cotados.length === 0) return [];
  const distintos = (valores: Array<string | null | undefined>) =>
    [...new Set(valores.map((v) => (v ?? '').trim()).filter((v) => v !== ''))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const moedas = distintos([...fixos.map((f) => f.moeda), ...cotados.map((c) => c.moeda)]);
  const incoterms = distintos([...fixos.map((f) => f.incoterm), ...cotados.map((c) => c.incoterm)]);
  const avisos: string[] = [];
  if (moedas.length > 1) avisos.push(`Moedas diferentes nesta PO (${moedas.join(' e ')}). O total estimado é mostrado por moeda.`);
  if (incoterms.length > 1) avisos.push(`Incoterms diferentes nesta PO (${incoterms.join(' e ')}). Confira no PDF antes de enviar.`);
  return avisos;
}

interface Props {
  cotados: readonly ForecastPoCotado[];
  selecionados: ReadonlySet<number>;
  /** Marca/desmarca o item (e o grupo da cotacao inteiro; quem decide e o pai). */
  onAlternar: (productId: number) => void;
  /** Envio em andamento. */
  desabilitado: boolean;
  /** Quantos itens ainda cabem na PO (limite de 50 menos os de preco fechado e os cotados ja marcados). */
  vagas: number;
  avisos: readonly string[];
}

export default function ForecastPoDiretaCotados({ cotados, selecionados, onAlternar, desabilitado, vagas, avisos }: Props) {
  if (cotados.length === 0) return null;

  // Um bloco de texto por cotacao: grupo com mais de um item e/ou itens de outra quinzena.
  const cotacoes = [...new Map(cotados.map((c) => [c.quoteRequestId, c.requestCode] as const)).entries()];
  const notas = cotacoes
    .map(([quoteRequestId, requestCode]) => {
      const grupo = cotados.filter((c) => c.elegivel && c.quoteRequestId === quoteRequestId);
      const outraQuinzena = [...new Set(grupo.flatMap((c) => (c.tambemCobre ?? []).filter((t) => !t.mesmaQuinzena).map((t) => t.nome)))];
      return { quoteRequestId, requestCode, grupo, outraQuinzena };
    })
    .filter((n) => n.grupo.length > 1 || n.outraQuinzena.length > 0);
  const notaDe = (quoteRequestId: number) => notas.find((n) => n.quoteRequestId === quoteRequestId);

  return (
    <div className="cmp-campo" data-testid="po-cotados" role="group" aria-labelledby="poCotadosTitulo">
      <span className="field-label" id="poCotadosTitulo">
        Incluir item cotado do mesmo fornecedor
      </span>
      <p className="cmp-po__dica">
        Só entra item com proposta vencedora deste fornecedor e cotação ainda sem PO. Vai no mesmo e-mail e nos mesmos PDFs.
      </p>
      <div className="cmp-po__itens" role="region" tabIndex={0} aria-labelledby="poCotadosTitulo">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Incluir na PO</span>
              </th>
              <th scope="col">Item</th>
              <th scope="col">Cotação</th>
              <th scope="col" className="cmp-po__num">
                Quantidade da proposta
              </th>
              <th scope="col" className="cmp-po__num">
                Preço da proposta
              </th>
            </tr>
          </thead>
          <tbody>
            {cotados.map((c) => {
              const marcado = selecionados.has(c.productId);
              const grupo = grupoDoCotado(cotados, c.productId);
              // Marcar leva o grupo inteiro: so cabe se o grupo ainda nao marcado couber nas vagas.
              const faltamVagas = !marcado && c.elegivel && grupo.length > vagas;
              const motivoId = `poCotadoMotivo-${c.productId}`;
              const nota = notaDe(c.quoteRequestId);
              const descricoes = [!c.elegivel && c.motivo ? motivoId : null, c.elegivel && nota ? `poCotadoGrupo-${c.quoteRequestId}` : null].filter(Boolean);
              return (
                <tr key={c.productId}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Incluir ${c.productName} na PO`}
                      aria-describedby={descricoes.length > 0 ? descricoes.join(' ') : undefined}
                      checked={marcado}
                      disabled={!c.elegivel || desabilitado || faltamVagas}
                      onChange={() => onAlternar(c.productId)}
                    />
                  </td>
                  <th scope="row">
                    {c.productName}
                    {!c.elegivel && c.motivo && (
                      <span id={motivoId} className="cmp-po__dica" style={{ display: 'block', fontWeight: 400 }}>
                        {c.motivo}
                      </span>
                    )}
                    {faltamVagas && (
                      <span className="cmp-po__dica" style={{ display: 'block', fontWeight: 400 }}>
                        A PO aceita no máximo 50 itens{grupo.length > 1 ? ` (esta cotação leva ${grupo.length} itens juntos)` : ''}.
                      </span>
                    )}
                  </th>
                  <td className="cmp-mono">{c.requestCode}</td>
                  <td className="cmp-po__num cmp-mono">
                    {c.elegivel && c.quantidade !== null ? `${kgBr(c.quantidade)} ${unidadeDe(c).toLowerCase()}` : '—'}
                  </td>
                  <td className="cmp-po__num cmp-mono">
                    {c.elegivel && c.preco !== null
                      ? `${moedaBr(c.preco, c.moeda)}/${unidadeDe(c).toLowerCase()}${c.incoterm ? ` · ${c.incoterm}` : ''}`
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {notas.map((n) => (
        <div key={n.quoteRequestId} id={`poCotadoGrupo-${n.quoteRequestId}`} data-testid={`po-cotados-grupo-${n.quoteRequestId}`}>
          {n.grupo.length > 1 && (
            <p className="cmp-po__dica">
              <strong>A PO cobre todos os itens desta cotação ({n.requestCode}):</strong> {n.grupo.map((g) => g.productName).join(', ')}. Marcar um item marca
              todos; desmarcar desmarca todos.
            </p>
          )}
          {n.outraQuinzena.length > 0 && (
            <p className="cmp-po-aviso cmp-po-aviso--atencao" role="status">
              <Icon name="alert-triangle" size={16} strokeWidth={1.9} />
              <span>
                A cotação {n.requestCode} também cobre itens de outra quinzena ({n.outraQuinzena.join(', ')}). Eles ficam como “PO enviada” junto com esta PO.
              </span>
            </p>
          )}
        </div>
      ))}
      <p className="cmp-po__dica">
        O item cotado fica como “PO enviada” e não soma na Qtd. final (a cotação já gravou a quantidade). Quantidade e preço vêm da proposta e
        servem só para conferência.
      </p>
      {avisos.map((aviso) => (
        <p key={aviso} className="cmp-po-aviso cmp-po-aviso--atencao" role="status">
          <Icon name="alert-triangle" size={16} strokeWidth={1.9} />
          <span>{aviso}</span>
        </p>
      ))}
    </div>
  );
}
