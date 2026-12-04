import { Icon } from '@/components/icons';
import { lerQuantidadePo } from '@/pages/Forecast/ForecastPoDiretaModal';
import { dataBr, kgBr } from '@/pages/Forecast/forecastPainel';
import type { ForecastPoConjuntaDaProposta } from '@/services/forecastPoDireta';
import { moedaBr } from '@/services/forecastPrecoFechado';

// Bloco "Incluir itens de preço fechado do mesmo fornecedor" do modal "Enviar Ordem de Compra" da Comparação (PO conjunta pelo
// caminho inverso). Lista os itens de preço fechado do fornecedor da proposta VENCEDORA, da quinzena da cotação e ainda sem PO.
// A quantidade (kg) nasce com a análise/sugerida do Forecast e é editável; o preço do cadastro aparece só para conferência (nunca
// viaja: o backend lê o cadastro). Item que não pode entrar fica desabilitado com o motivo. A cotação segue a regra da PO conjunta:
// a PO é da proposta inteira (os itens dela ligados à quinzena vão juntos e NÃO somam na Qtd. final).

const kgParaCampo = (kg: number): string => String(kg).replace('.', ',');

/** Quantidade que pre-preenche o campo do item (a referência do Forecast: análise quando existe, senão a sugerida). */
export const quantidadeInicialDoFixo = (referenciaKg: number): string => kgParaCampo(referenciaKg);

interface Props {
  dados: ForecastPoConjuntaDaProposta;
  /** Itens de preço fechado marcados para ir na PO. */
  marcados: ReadonlySet<number>;
  /** Quantidade digitada (texto, em kg) por produto. */
  quantidades: Readonly<Record<number, string>>;
  onAlternar: (productId: number) => void;
  onQuantidade: (productId: number, texto: string) => void;
  /** Envio em andamento. */
  desabilitado: boolean;
  /** Quantos itens de preço fechado ainda cabem na PO (limite de 50 menos o grupo da cotação e os já marcados). */
  vagas: number;
  avisos: readonly string[];
}

export default function PurchaseOrderPrecoFechado({ dados, marcados, quantidades, onAlternar, onQuantidade, desabilitado, vagas, avisos }: Props) {
  // Sem bloco: só o motivo (quando há). Sem motivo e sem itens a oferecer, nada aparece.
  if (!dados.disponivel) {
    if (!dados.motivo) return null;
    return (
      <p className="cmp-po-aviso cmp-po-aviso--info" role="status" data-testid="po-fixos-motivo">
        <Icon name="info" size={16} strokeWidth={1.9} />
        <span>{dados.motivo}</span>
      </p>
    );
  }
  if (dados.fixos.length === 0) return null;

  const nomesDoGrupo = dados.cotados.map((c) => c.productName);
  const quinzena = dados.quinzena ?? '';

  return (
    <div className="cmp-campo" data-testid="po-fixos" role="group" aria-labelledby="poFixosTitulo">
      <span className="field-label" id="poFixosTitulo">
        Incluir itens de preço fechado do mesmo fornecedor
      </span>
      <p className="cmp-po__dica">
        Só entra item de preço fechado de {dados.fornecedor} na quinzena {quinzena} e ainda sem PO. Vai no mesmo e-mail e nos mesmos PDFs.
      </p>
      <div className="cmp-po__itens" role="region" tabIndex={0} aria-labelledby="poFixosTitulo">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Incluir na PO</span>
              </th>
              <th scope="col">Item</th>
              <th scope="col" className="cmp-po__num">
                Análise / sugerida (kg)
              </th>
              <th scope="col" className="cmp-po__num">
                Quantidade da PO (kg)
              </th>
              <th scope="col" className="cmp-po__num">
                Preço do cadastro
              </th>
            </tr>
          </thead>
          <tbody>
            {dados.fixos.map((f) => {
              const marcado = marcados.has(f.productId);
              const faltamVagas = !marcado && f.elegivel && vagas <= 0;
              const motivoId = `poFixoMotivo-${f.productId}`;
              const lida = lerQuantidadePo(quantidades[f.productId] ?? '');
              return (
                <tr key={f.productId}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Incluir ${f.nome} na PO`}
                      aria-describedby={!f.elegivel && f.motivo ? motivoId : undefined}
                      checked={marcado}
                      disabled={!f.elegivel || desabilitado || faltamVagas}
                      onChange={() => onAlternar(f.productId)}
                    />
                  </td>
                  <th scope="row">
                    {f.nome}
                    {!f.elegivel && f.motivo && (
                      <p id={motivoId} className="cmp-po__dica">
                        {f.motivo}
                      </p>
                    )}
                    {faltamVagas && (
                      <p className="cmp-po__dica">
                        A PO aceita no máximo 50 itens{dados.cotados.length > 1 ? ` (esta cotação leva ${dados.cotados.length} itens juntos)` : ''}.
                      </p>
                    )}
                  </th>
                  <td className="cmp-po__num cmp-mono">
                    {f.elegivel ? (
                      <>
                        {kgBr(f.referenciaKg)}
                        <span className="cmp-po__dica"> {f.origem === 'analise' ? 'análise' : 'sugerida'}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="cmp-po__num">
                    {f.elegivel ? (
                      <>
                        <input
                          className="input cmp-mono"
                          inputMode="decimal"
                          aria-label={`Quantidade da PO de ${f.nome} (kg)`}
                          aria-invalid={marcado && !lida.ok}
                          value={quantidades[f.productId] ?? ''}
                          disabled={desabilitado}
                          onChange={(e) => onQuantidade(f.productId, e.target.value)}
                        />
                        {marcado && !lida.ok && <span className="cmp-po__contador cmp-po__contador--excedido">{lida.erro}</span>}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="cmp-po__num cmp-mono">
                    {f.preco !== null
                      ? `${moedaBr(f.preco, f.moeda)}/kg${f.incoterm ? ` · ${f.incoterm}` : ''}${f.validoAte ? ` · até ${dataBr(f.validoAte)}` : ''}`
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="cmp-po__dica" data-testid="po-fixos-nota">
        Os itens desta cotação ligados à quinzena {quinzena} vão juntos (a PO é da proposta inteira)
        {nomesDoGrupo.length > 0 ? `: ${nomesDoGrupo.join(', ')}` : ''}. Cada item de preço fechado marcado soma na Qtd. final do próprio item; os da cotação não somam.
      </p>
      {dados.outraQuinzena.length > 0 && (
        <p className="cmp-po-aviso cmp-po-aviso--atencao" role="status" data-testid="po-fixos-outra-quinzena">
          <Icon name="alert-triangle" size={16} strokeWidth={1.9} />
          <span>
            A cotação também cobre itens de outra quinzena ({dados.outraQuinzena.map((o) => o.nome).join(', ')}). Eles ficam como “PO enviada” junto com esta PO.
          </span>
        </p>
      )}
      {avisos.map((aviso) => (
        <p key={aviso} className="cmp-po-aviso cmp-po-aviso--atencao" role="status">
          <Icon name="alert-triangle" size={16} strokeWidth={1.9} />
          <span>{aviso}</span>
        </p>
      ))}
    </div>
  );
}
