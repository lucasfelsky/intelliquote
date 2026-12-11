import { memo, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import type { ForecastLinha } from '@/services/forecast';
import { DURACAO_CONTAGEM_MS, numeroDoResumo, resumoDaLinha, tituloPorMes } from './forecastTelaCheia';

// Barrinha logo abaixo da linha selecionada da tela cheia: Estoque + Chegadas = Estoque + chegadas | Programacoes.
// A linha e `aria-hidden` (nao entra em `aria-rowcount` nem nas consultas por papel `row`): o leitor de tela recebe o mesmo conteudo
// pela regiao aria-live do overlay. A 2a `tr` (oculta) so mantem a paridade da zebra (`.fc-row:nth-child(even)`) das linhas de baixo.

interface NumeroProps {
  valor: number;
  /** Liga a contagem de 0 ao valor (ease-out cubico); desligado mostra o valor final direto. */
  contar: boolean;
}

/** Folha do numero: so ela re-renderiza durante a contagem (estado local, 1 quadro por vez); cancela o quadro ao desmontar. */
function Numero({ valor, contar }: NumeroProps) {
  const [exibido, setExibido] = useState(0);
  useEffect(() => {
    if (!contar) return undefined;
    let quadro = 0;
    let inicio: number | null = null;
    const passo = (agora: number) => {
      if (inicio === null) inicio = agora;
      const t = Math.min(1, (agora - inicio) / DURACAO_CONTAGEM_MS);
      setExibido(valor * (1 - (1 - t) ** 3));
      if (t < 1) quadro = window.requestAnimationFrame(passo);
    };
    quadro = window.requestAnimationFrame(passo);
    return () => window.cancelAnimationFrame(quadro);
  }, [valor, contar]);
  return <>{numeroDoResumo(contar ? exibido : valor)}</>;
}

interface Props {
  linha: Pick<ForecastLinha, 'linha' | 'U' | 'chegadas' | 'programacoes'>;
  /** Colunas da tabela (Nº + ITENS + colunas do painel). */
  colSpan: number;
  rotulos: { chegadas: string[]; programacoes: string[] };
  contar: boolean;
}

const ForecastResumoLinha = memo(function ForecastResumoLinha({ linha, colSpan, rotulos, contar }: Props) {
  const resumo = useMemo(() => resumoDaLinha(linha), [linha]);
  return (
    <>
      <tr className="fc-resumo" aria-hidden="true">
        <td colSpan={colSpan}>
          <div className="fc-resumo__conteudo">
            <span className="fc-resumo__canto" />
            <span className="fc-resumo__chip">
              <Icon name="package" size={14} />
              Estoque
              <b title="Estoque total (coluna TOTAL)">
                <Numero valor={resumo.estoque} contar={contar} />
              </b>
            </span>
            <span className="fc-resumo__op">+</span>
            <span className="fc-resumo__chip">
              <Icon name="ship" size={14} />
              Chegadas
              <b title={tituloPorMes(resumo.chegadasPorMes, rotulos.chegadas)}>
                <Numero valor={resumo.chegadas} contar={contar} />
              </b>
            </span>
            <span className="fc-resumo__op">=</span>
            <span className="fc-resumo__chip fc-resumo__chip--soma">
              <Icon name="layers" size={14} />
              Estoque + chegadas
              <b>
                <Numero valor={resumo.estoqueMaisChegadas} contar={contar} />
              </b>
            </span>
            <span className="fc-resumo__sep" />
            <span className="fc-resumo__chip fc-resumo__chip--prog">
              <Icon name="clock" size={14} />
              Programações
              <b title={tituloPorMes(resumo.programacoesPorMes, rotulos.programacoes)}>
                <Numero valor={resumo.programacoes} contar={contar} />
              </b>
            </span>
          </div>
        </td>
      </tr>
      <tr className="fc-resumo-par" hidden aria-hidden="true" />
    </>
  );
});

export default ForecastResumoLinha;
