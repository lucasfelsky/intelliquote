import { textoDaEtiqueta } from './forecastGrupoBusca';

/** Etiqueta da busca por grupo: "Grupo X · N itens" (N = itens exibidos). O `title` leva o texto inteiro (a etiqueta encolhe com reticencias). */
export default function ForecastEtiquetaGrupo({ nome, n }: { nome: string; n: number }) {
  return (
    <span className="fc-etiqueta-grupo" title={textoDaEtiqueta(nome, n)}>
      Grupo <b>{nome}</b> · {n} {n === 1 ? 'item' : 'itens'}
    </span>
  );
}
