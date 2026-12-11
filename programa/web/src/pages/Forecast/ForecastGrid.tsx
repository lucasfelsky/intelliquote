import { memo, useCallback, useMemo, useRef, type CSSProperties, type MouseEvent, type MutableRefObject, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router-dom';
import type { ForecastDivergencia, ForecastLinha, ForecastStatus } from '@/services/forecast';
import type { StatusDoPainel } from './forecastTrackingRegras';
import { descreverDivergencia, GRUPOS, motivoSemSugestao, seloPendenteTexto, STATUS_ROTULO, type ColunaPainel, type GrupoId } from './forecastPainel';
import { Icon } from '@/components/icons';
import { semVendaHa6Meses } from './forecastSemVenda';
import { LARGURA_N_COMPACTA, larguraItemCompacta, LINHAS_ANIMADAS } from './forecastTelaCheia';
import { celulasDoTotal, textoItensDoGrupo } from './forecastTotalGrupo';
import ForecastResumoLinha from './ForecastResumoLinha';
import { useDeslizarSelecao } from './useDeslizarSelecao';
import { ESTILO_SCROLL_JANELADO, useJanelaDeLinhas } from './useJanelaDeLinhas';

/** `normal` = a grade da pagina; `compacta` = a da tela cheia (fonte menor, colunas estreitas, sem a fonte no subtitulo do item). */
export type DensidadeDaGrade = 'normal' | 'compacta';

export type DivergenciasPorCelula = ReadonlyMap<string, ForecastDivergencia>;

export function chaveDaDivergencia(linha: number, coluna: string): string {
  return `${linha}|${coluna}`;
}

interface RowProps {
  linha: ForecastLinha;
  colunas: ColunaPainel[];
  inicios: boolean[];
  divergencias: DivergenciasPorCelula;
  /** Query string (com `?`) do destino do item: quinzena, filtro, busca e colunas ocultas. */
  buscaDoItem: string;
  /** Classe `fc-status--*` e rotulo do status da compra (derivado da cotacao vinculada, ou o congelado). */
  statusClasse: ForecastStatus;
  statusRotulo: string;
  densidade: DensidadeDaGrade;
  /** Indice ABSOLUTO da linha na lista (a cascata de entrada da grade compacta e o `aria-rowindex` dependem dele, nao da posicao na janela). */
  ordem: number;
  /** Tela cheia: a linha selecionada (`sel` + `aria-current`). Boolean por linha: trocar a selecao re-renderiza so 2 `Row`. */
  selecionada: boolean;
  /** Compacta: largura medida (px) do Nº; ausente = os 30 px do CSS. Numero estavel: o memo da `Row` segue valendo. */
  larguraN?: number;
}

/** Largura medida do Nº na grade compacta: inline (o CSS fixa 30 px sem variavel nem `!important`; o inline vence). */
function estiloDoN(larguraN: number | undefined): CSSProperties | undefined {
  return larguraN === undefined ? undefined : { width: larguraN, minWidth: larguraN, maxWidth: larguraN };
}
function estiloDoItem(larguraN: number | undefined): CSSProperties | undefined {
  return larguraN === undefined ? undefined : { left: larguraN };
}

const Row = memo(function Row({ linha, colunas, inicios, divergencias, buscaDoItem, statusClasse, statusRotulo, densidade, ordem, selecionada, larguraN }: RowProps) {
  const compacta = densidade === 'compacta';
  const medidoN = compacta ? larguraN : undefined;
  // FZ4: linha sem cadastro nao tem produto/fonte: "Cotacao nao enviada" sugeriria uma acao impossivel, entao o status some (o selo explica).
  // Na grade compacta a fonte ja tem a sua coluna: o subtitulo traz so o status.
  const fonteEStatus = [compacta ? '' : linha.fonte, linha.pendenteCadastro ? '' : statusRotulo].filter(Boolean).join(' · ');
  const semVenda = semVendaHa6Meses(linha);
  const animada = compacta && ordem < LINHAS_ANIMADAS;
  return (
    // So as primeiras linhas (as que cabem na janela) entram em cascata; as demais nao animam (centenas de camadas animadas travavam a abertura).
    <tr
      className={`${animada ? 'fc-row fctc-linha' : 'fc-row'}${selecionada ? ' sel' : ''}`}
      style={animada ? ({ '--k': Math.min(ordem, 22) } as CSSProperties) : undefined}
      aria-rowindex={ordem + 3}
      aria-current={selecionada ? 'true' : undefined}
      data-linha={linha.linha}
    >
      <td className="fc-cell fc-fixa fc-fixa--n" style={estiloDoN(medidoN)}>
        {compacta ? <span className="fctc-cel">{linha.n ?? ''}</span> : (linha.n ?? '')}
      </td>
      <td className={`fc-cell fc-fixa fc-fixa--item fc-status--${statusClasse}`} style={estiloDoItem(medidoN)}>
        <Link
          className="fc-item"
          to={{ pathname: `/forecast/item/${linha.linha}`, search: buscaDoItem }}
          title="Ver memória de cálculo"
        >
          <span className="fc-item__nome">{linha.item}</span>{' '}
          <span className="fc-item__fonte">
            {linha.pendenteCadastro && (
              <>
                <span className={`fcpc-selo fcpc-selo--${linha.pendenteCadastro}`} title={motivoSemSugestao(linha.pendenteCadastro)}>
                  {seloPendenteTexto(linha.pendenteCadastro)}
                </span>{' '}
              </>
            )}
            {semVenda && (
              <span className="fcsv-selo" title="Sem venda há 6 meses ou mais">
                <Icon name="clock" size={12} />
                <span className="sr-only">sem venda ≥6 meses</span>
              </span>
            )}
            {semVenda && ' '}
            {fonteEStatus}
          </span>
        </Link>
      </td>
      {colunas.map((c, i) => {
        const divergencia = c.colunaPlanilha
          ? divergencias.get(chaveDaDivergencia(linha.linha, c.colunaPlanilha))
          : undefined;
        const texto = c.texto(linha);
        const classes = [
          'fc-cell',
          inicios[i] ? 'fc-cell--divisa' : '',
          c.esquerda ? 'fc-cell--esq' : '',
          texto === '-' || texto === '' ? 'fc-cell--vazio' : '',
          /^-\d/.test(texto) ? 'fc-cell--neg' : '',
          divergencia ? 'fc-cell--diverge' : '',
          c.classe?.(linha) ?? '',
        ]
          .filter(Boolean)
          .join(' ');
        const destaque = texto !== '' ? c.destaque?.(linha) : undefined;
        const title = divergencia
          ? descreverDivergencia(divergencia)
          : c.id === 'obs' && texto !== ''
            ? texto
            : c.titulo?.(linha);
        const acessivel = c.textoAcessivel?.(linha);
        const proprio = c.celula?.(linha, { texto, destaque });
        const conteudo = proprio ?? (destaque ? <span className={destaque}>{texto}</span> : texto);
        return (
          <td key={c.id} className={classes} title={title}>
            {/* Compacta: o conteudo vai num span que, ao passar o mouse, vira a previa da celula (CSS; o texto do `acessivel` fica de fora). */}
            {compacta ? <span className="fctc-cel">{conteudo}</span> : conteudo}
            {acessivel && <span className="sr-only">{acessivel}</span>}
          </td>
        );
      })}
    </tr>
  );
});

/** Tela cheia: linha selecionada com a barrinha de somas logo abaixo. Ausente (tela normal) = grade sem nenhuma marca de selecao. */
export interface SelecaoDaGrade {
  /** `linha.linha` da selecionada (ja validada pelo overlay); nulo = nenhuma. */
  linha: number | null;
  /** Incrementa so por acao do usuario: so ai ha deslize e rolagem. */
  seq: number;
  /** Seta: rola ate a selecao ficar a vista. */
  rolar: boolean;
  /** Movimento permitido: liga o deslize e a contagem dos numeros. */
  animar: boolean;
  rotulos: { chegadas: string[]; programacoes: string[] };
  onSelecionar: (linha: number) => void;
}

interface Props {
  colunas: ColunaPainel[];
  linhas: ForecastLinha[];
  divergencias: DivergenciasPorCelula;
  buscaDoItem: string;
  legenda: string;
  mensagemVazia?: string;
  /** Status da compra por `linha.linha`; ausente/`null` = status congelado da importacao. */
  statusPorLinha?: ReadonlyMap<number, StatusDoPainel> | null;
  /** Tela cheia: `compacta` (padrao `normal` = a tela de sempre). */
  densidade?: DensidadeDaGrade;
  /** `aria-label` da regiao rolavel (a tela cheia usa um nome proprio para nao haver duas regioes iguais). */
  rotuloRegiao?: string;
  /** Compacta: fator de `zoom` que faz a grade caber sem rolar para o lado (1 = sem reducao). */
  escala?: number;
  /** Compacta: largura natural da tabela (px), aplicada quando `escala < 1`; senao a tabela ocupa 100%. */
  larguraTabela?: number | null;
  /** Compacta: largura (px) da coluna ITENS (156; 240 em tela larga). */
  larguraItem?: number;
  /** Ref da regiao rolavel (a tela cheia mede a largura util dela). */
  refRolagem?: Ref<HTMLDivElement>;
  /** Compacta: liga a cascata de entrada das linhas (`fctc-anim` no tbody). */
  animarLinhas?: boolean;
  /** Retorno da pagina do item (so ao montar): `linha.linha` que recebe rolagem e foco. Nulo/ausente = nenhuma. */
  focarLinha?: number | null;
  /** Tela cheia: linha selecionada, barrinha de somas e clique que seleciona. */
  selecao?: SelecaoDaGrade;
  /** Busca por grupo: linha de TOTAL fixa no rodape da area rolavel (`tfoot`), somando as `linhas` dadas (as do grupo, ja filtradas). Nulo/ausente ou lista vazia = sem total. */
  totalDoGrupo?: { nome: string; linhas: readonly ForecastLinha[] } | null;
  /** Compacta: largura medida (px) da coluna Nº (ausente = 30). */
  larguraN?: number;
}

export default function ForecastGrid({
  colunas,
  linhas,
  divergencias,
  buscaDoItem,
  legenda,
  mensagemVazia = 'Nenhum produto com esses filtros.',
  statusPorLinha,
  densidade = 'normal',
  rotuloRegiao = 'Grade do Forecast',
  escala = 1,
  larguraTabela = null,
  larguraItem = larguraItemCompacta(false),
  refRolagem,
  animarLinhas = false,
  focarLinha = null,
  selecao,
  totalDoGrupo = null,
  larguraN,
}: Props) {
  const compacta = densidade === 'compacta';
  const medidoN = compacta ? larguraN : undefined;
  const temTotal = totalDoGrupo !== null && totalDoGrupo.linhas.length > 0;
  const celulasDoRodape = useMemo(
    () => (temTotal && totalDoGrupo ? celulasDoTotal(colunas, totalDoGrupo.linhas) : []),
    [temTotal, totalDoGrupo, colunas],
  );
  // Janela virtual: so as linhas perto da area visivel existem no DOM (as demais viram `<tr>` espacadoras). Sem medida, tudo montado.
  const rolagem = useRef<HTMLDivElement>(null);
  const aoMontarRolagem = useCallback(
    (el: HTMLDivElement | null) => {
      (rolagem as MutableRefObject<HTMLDivElement | null>).current = el;
      if (typeof refRolagem === 'function') refRolagem(el);
      else if (refRolagem) (refRolagem as MutableRefObject<HTMLDivElement | null>).current = el;
    },
    [refRolagem],
  );
  const chaves = useMemo(() => linhas.map((l) => l.linha), [linhas]);
  const janela = useJanelaDeLinhas({ refRolagem: rolagem, total: linhas.length, densidade, escala, chaves, focarLinha });
  const linhaSelecionada = selecao?.linha ?? null;
  const indiceSelecionada = useMemo(
    () => (linhaSelecionada === null ? -1 : chaves.indexOf(linhaSelecionada)),
    [chaves, linhaSelecionada],
  );
  useDeslizarSelecao({
    refRolagem: rolagem,
    linhaSelecionada,
    indice: indiceSelecionada,
    seq: selecao?.seq ?? 0,
    rolar: selecao?.rolar ?? false,
    animar: selecao?.animar ?? false,
    rolarAteIndice: janela.rolarAteIndice,
  });
  const aoSelecionar = selecao?.onSelecionar;
  // Clique delegado (so com `selecao`): sem preventDefault/stopPropagation, o link do ITENS e as celulas editaveis seguem como sempre.
  const aoClicarNaLinha = useCallback(
    (e: MouseEvent<HTMLTableSectionElement>) => {
      if (!aoSelecionar) return;
      const alvo = e.target as Element | null;
      const dado = alvo?.closest?.('tr.fc-row')?.getAttribute('data-linha');
      if (dado === null || dado === undefined) return;
      const linha = Number(dado);
      if (Number.isFinite(linha) && linha !== linhaSelecionada) aoSelecionar(linha);
    },
    [aoSelecionar, linhaSelecionada],
  );
  // Colunas vizinhas do mesmo grupo viram uma faixa so no cabecalho.
  const faixas = useMemo(() => {
    const lista: Array<{ grupo: GrupoId; span: number }> = [];
    for (const c of colunas) {
      const ultima = lista[lista.length - 1];
      if (ultima && ultima.grupo === c.grupo) ultima.span += 1;
      else lista.push({ grupo: c.grupo, span: 1 });
    }
    return lista;
  }, [colunas]);
  const inicios = useMemo(() => colunas.map((c, i) => i > 0 && colunas[i - 1]?.grupo !== c.grupo), [colunas]);

  const tabela = (
    <table
      className="fc-grid"
      style={compacta ? { width: escala < 1 && larguraTabela ? larguraTabela : '100%' } : undefined}
      aria-rowcount={linhas.length + 2 + (temTotal ? 1 : 0)}
    >
      <caption className="sr-only">{legenda}</caption>
      <colgroup>
        {compacta ? <col style={{ width: larguraN ?? LARGURA_N_COMPACTA }} /> : <col style={{ width: 44 }} />}
        {compacta ? <col style={{ width: larguraItem }} /> : <col style={{ width: 240 }} />}
        {colunas.map((c) => (
          // Compacta: a coluna flexivel (OBS.) fica sem width e absorve o que sobra da largura da tabela.
          <col key={c.id} style={compacta && c.larguraFlexivel ? undefined : { width: c.largura }} />
        ))}
      </colgroup>
      <thead>
        <tr className="fc-faixas" aria-rowindex={1}>
          <th className="fc-fixa fc-fixa--n" scope="col" rowSpan={2} style={estiloDoN(medidoN)}>
            Nº
          </th>
          <th className="fc-fixa fc-fixa--item" scope="col" rowSpan={2} style={estiloDoItem(medidoN)}>
            ITENS
          </th>
          {faixas.map((faixa, i) => (
            <th
              key={i}
              colSpan={faixa.span}
              scope="colgroup"
              className={`fc-faixa fc-faixa--${faixa.grupo}`}
              style={compacta ? ({ '--k': i + 1 } as CSSProperties) : undefined}
            >
              {GRUPOS[faixa.grupo]}
            </th>
          ))}
        </tr>
        <tr className="fc-rotulos" aria-rowindex={2}>
          {colunas.map((c, i) => (
            <th
              key={c.id}
              scope="col"
              className={[
                'fc-rotulo',
                // Rotulos em tom de atencao (mock v68): grupo ESTOQUE e a coluna do mes atual.
                c.grupo === 'est' || c.rotulo.includes('(ATUAL)') ? 'fc-rotulo--atencao' : '',
                inicios[i] ? 'fc-cell--divisa' : '',
                c.esquerda ? 'fc-cell--esq' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              title={compacta && c.rotuloLongo !== c.rotuloCurto ? c.rotuloLongo : undefined}
            >
              {compacta && c.rotuloCurto !== undefined && c.rotuloLongo !== undefined && c.rotuloCurto !== c.rotuloLongo ? (
                // Compacta: o curto aparece; o longo vai para leitor de tela e title (o nome acessivel segue o da tela normal).
                <>
                  <span aria-hidden="true">{c.rotuloCurto}</span>
                  <span className="sr-only">{c.rotuloLongo}</span>
                </>
              ) : (
                (compacta ? c.rotuloCurto : undefined) ?? c.rotulo
              )}
              {c.rotuloExtra}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className={compacta && animarLinhas ? 'fctc-anim' : undefined} onClick={selecao ? aoClicarNaLinha : undefined}>
        {linhas.length === 0 ? (
          <tr>
            <td className="fc-vazio" colSpan={colunas.length + 2}>
              {mensagemVazia}
            </td>
          </tr>
        ) : (
          janela.trechos.flatMap((trecho, t): ReactNode[] => {
            if (trecho.tipo === 'espaco') {
              // Espacadora: leva a altura das linhas puladas (px CSS, dentro do zoom); a 2a, quando houver, so acerta a paridade da zebra.
              return Array.from({ length: trecho.qtd }, (_, q) => (
                <tr key={`espaco-${t}-${q}`} aria-hidden="true" className="fc-espaco">
                  <td colSpan={colunas.length + 2} style={{ height: q === 0 ? trecho.linhas * janela.passoCss : 0, padding: 0, border: 0 }} />
                </tr>
              ));
            }
            const montadas: ReactNode[] = [];
            for (let ordem = trecho.de; ordem < trecho.ate; ordem += 1) {
              const linha = linhas[ordem];
              if (!linha) continue;
              const status = statusPorLinha?.get(linha.linha);
              montadas.push(
                <Row
                  key={linha.linha}
                  linha={linha}
                  colunas={colunas}
                  inicios={inicios}
                  divergencias={divergencias}
                  buscaDoItem={buscaDoItem}
                  statusClasse={status?.classe ?? linha.status}
                  statusRotulo={status?.rotulo ?? STATUS_ROTULO[linha.status]}
                  densidade={densidade}
                  ordem={ordem}
                  selecionada={selecao !== undefined && linha.linha === linhaSelecionada}
                  larguraN={medidoN}
                />,
              );
              if (selecao && linha.linha === linhaSelecionada) {
                montadas.push(
                  <ForecastResumoLinha
                    key={`resumo-${linha.linha}`}
                    linha={linha}
                    colSpan={colunas.length + 2}
                    rotulos={selecao.rotulos}
                    contar={selecao.animar}
                  />,
                );
              }
            }
            return montadas;
          })
        )}
      </tbody>
      {temTotal && totalDoGrupo && (
        // Fora do `tbody`: nao entra na zebra, no clique que seleciona, na medicao da janela nem na cascata. Nao e `.fc-row`: nunca e selecionavel.
        <tfoot>
          <tr className="fc-total-grupo" aria-rowindex={linhas.length + 3} aria-label={`Total do grupo ${totalDoGrupo.nome}`}>
            <td className="fc-cell fc-fixa fc-fixa--n" style={estiloDoN(medidoN)} />
            <td className="fc-cell fc-fixa fc-fixa--item" style={estiloDoItem(medidoN)} title={`TOTAL · ${totalDoGrupo.nome}`}>
              <span className="fc-total-grupo__rotulo">TOTAL · {totalDoGrupo.nome}</span>
              <span className="fc-total-grupo__sub">{textoItensDoGrupo(totalDoGrupo.linhas.length)}</span>
            </td>
            {colunas.map((c, i) => (
              <td
                key={c.id}
                className={['fc-cell', inicios[i] ? 'fc-cell--divisa' : '', c.esquerda ? 'fc-cell--esq' : ''].filter(Boolean).join(' ')}
              >
                {celulasDoRodape[i] ?? ''}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );

  return (
    <div
      ref={aoMontarRolagem}
      className={temTotal ? 'fc-scroll fc-scroll--com-total' : 'fc-scroll'}
      tabIndex={0}
      role="region"
      aria-label={rotuloRegiao}
      style={janela.janelada ? ESTILO_SCROLL_JANELADO : undefined}
    >
      {compacta ? (
        <div className="fctc-zoom" style={{ zoom: String(escala) }}>
          {tabela}
        </div>
      ) : (
        tabela
      )}
    </div>
  );
}
