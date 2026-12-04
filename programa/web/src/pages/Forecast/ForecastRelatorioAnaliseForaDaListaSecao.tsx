import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ForecastGrupoRelatorio } from '@/services/forecast';
import { forecastCotacaoLoteKeys, getForecastCandidatos } from '@/services/forecastCotacaoLote';
import type { ForecastDecisao } from '@/services/forecastDecisoes';
import { kgBr } from './forecastPainel';
import {
  agruparAnaliseForaDaLista,
  linhasAnaliseForaDaLista,
  type LinhaAnaliseForaDaLista,
} from './forecastRelatorioAnaliseForaDaLista';

// Secao do relatorio de compras: itens FORA da lista de compra que receberam quantidade no Painel (analise forecast), com ou
// sem demanda. So leitura: a quantidade se edita no Painel. Nao entra nos totais, na urgencia, no XLSX nem na impressao.

/**
 * Linhas da secao (todas, sem a busca). Os candidatos vem do mesmo cache do pop-up "Criar cotacao"; a consulta so roda
 * quando ha decisao de item fora da lista (sem decisao assim, o relatorio nao faz o GET). Sem dados = vazio.
 */
export function useAnaliseForaDaLista(
  snapshotId: number,
  grupos: ReadonlyArray<Pick<ForecastGrupoRelatorio, 'itens'>> | undefined,
  mapa: ReadonlyMap<number, ForecastDecisao> | undefined,
): LinhaAnaliseForaDaLista[] {
  const temDecisaoFora = useMemo(() => {
    if (!grupos || !mapa || mapa.size === 0) return false;
    const naLista = new Set(grupos.flatMap((g) => g.itens.flatMap((i) => (i.productId != null ? [i.productId] : []))));
    return [...mapa.keys()].some((id) => !naLista.has(id));
  }, [grupos, mapa]);
  const candidatos = useQuery({
    queryKey: forecastCotacaoLoteKeys.candidatos(snapshotId, null),
    queryFn: () => getForecastCandidatos(snapshotId, null),
    enabled: temDecisaoFora,
  });
  return useMemo(
    () => (grupos && mapa ? linhasAnaliseForaDaLista(grupos, mapa, candidatos.data) : []),
    [grupos, mapa, candidatos.data],
  );
}

const plural = (n: number, singular: string, pluralForm: string) => (n === 1 ? singular : pluralForm);

function CelulaCotacao({ linha }: { linha: LinhaAnaliseForaDaLista }) {
  return linha.cotavel ? (
    <span className="badge badge--info">Candidato a cotação</span>
  ) : (
    <span className="fcr-fraco">Não entra na cotação</span>
  );
}

interface Props {
  linhas: LinhaAnaliseForaDaLista[];
  /** Termo da busca do relatorio (nome ou codigo). */
  termo: string;
}

export default function ForecastRelatorioAnaliseForaDaLista({ linhas, termo }: Props) {
  const fontes = useMemo(() => agruparAnaliseForaDaLista(linhas, termo), [linhas, termo]);
  const secao = useRef<HTMLElement>(null);

  // A secao nao sai no papel: sem mexer no CSS global, ela some durante a impressao (beforeprint/afterprint, que cobrem o
  // botao e o Ctrl+P) e volta depois.
  useEffect(() => {
    const esconder = () => {
      if (secao.current) secao.current.hidden = true;
    };
    const mostrar = () => {
      if (secao.current) secao.current.hidden = false;
    };
    window.addEventListener('beforeprint', esconder);
    window.addEventListener('afterprint', mostrar);
    return () => {
      window.removeEventListener('beforeprint', esconder);
      window.removeEventListener('afterprint', mostrar);
    };
  }, []);

  if (linhas.length === 0) return null;
  const mostradas = fontes.reduce((n, f) => n + f.linhas.length, 0);
  const titulo =
    mostradas === linhas.length
      ? `${linhas.length} ${plural(linhas.length, 'item', 'itens')}`
      : `${mostradas} de ${linhas.length} ${plural(linhas.length, 'item', 'itens')}`;

  return (
    <section
      ref={secao}
      className="fc-card fcr-grupo fcr-sem-consumo fcr-fora-analise"
      aria-label="Fora da lista de compra com análise forecast"
    >
      <p className="fcr-caption">
        <span className="fcr-caption__corpo">Fora da lista de compra com análise forecast: {titulo}</span>
      </p>
      {fontes.length === 0 && <p className="fcr-sem-consumo__nota">Nenhum item desta seção casa com a busca.</p>}
      {fontes.map((f) => (
        <div key={f.semFonte ? '__sem-fonte' : f.titulo} className="fcr-scroll" role="region" tabIndex={0} aria-label={`Fora da lista de compra: ${f.titulo}`}>
          <table className="fcr-tabela fcr-tabela--compacta">
            <caption className="fcr-caption">
              <span className="fcr-caption__corpo">
                {f.titulo} · {f.linhas.length} {plural(f.linhas.length, 'item', 'itens')}
              </span>
            </caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Códigos</th>
                <th scope="col">Motivo</th>
                <th scope="col" className="fcr-num">
                  Análise forecast (kg)
                </th>
                <th scope="col">Cotação</th>
              </tr>
            </thead>
            <tbody>
              {f.linhas.map((l) => (
                <tr key={l.productId} className="fcr-linha">
                  <th scope="row">
                    <div className="fcr-item">
                      <span className="fcr-item__nome">{l.item}</span>
                    </div>
                  </th>
                  <td>
                    <span className="fcr-item__codigos">{l.codigos.join(' · ')}</span>
                  </td>
                  <td>{l.rotulo}</td>
                  <td className="fcr-num">{kgBr(l.kg)}</td>
                  <td>
                    <CelulaCotacao linha={l} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <p className="fcr-sem-consumo__nota">A quantidade se edita no Painel.</p>
    </section>
  );
}
