import { useId } from 'react';

interface Props {
  porto: string;
  prazo: string;
  desabilitado: boolean;
  onPorto: (valor: string) => void;
  onPrazo: (valor: string) => void;
}

// Porto de destino e prazo (opcionais) do pop-up "Criar cotação": valem para TODAS as cotações geradas no lote.
// Vazio = o campo não vai no corpo. Sem regra de data passada (igual à tela de nova cotação e ao servidor).
export function ForecastDadosDaCotacao({ porto, prazo, desabilitado, onPorto, onPrazo }: Props) {
  const id = useId();
  const idPorto = `${id}-porto`;
  const idPrazo = `${id}-prazo`;
  const idDicaPrazo = `${id}-prazo-dica`;
  return (
    <section aria-label="Dados das cotações" className="fcl-secao">
      <div className="fcl-secao__cab">
        <h3>Dados das cotações</h3>
      </div>
      <p className="fcl-dica">Valem para todas as cotações geradas agora. Opcionais.</p>
      <div className="form-grid">
        <div>
          <label className="field-label" htmlFor={idPorto}>
            Porto de destino
          </label>
          <input
            id={idPorto}
            type="text"
            className="input"
            placeholder="Ex.: Porto de Santos"
            maxLength={120}
            autoComplete="off"
            value={porto}
            disabled={desabilitado}
            onChange={(e) => onPorto(e.target.value)}
          />
        </div>
        <div>
          <label className="field-label" htmlFor={idPrazo}>
            Prazo
          </label>
          <input
            id={idPrazo}
            type="date"
            className="input"
            aria-describedby={idDicaPrazo}
            value={prazo}
            disabled={desabilitado}
            onChange={(e) => onPrazo(e.target.value)}
          />
          <span id={idDicaPrazo} className="fcl-dica">
            Com prazo, o link do portal do fornecedor vale até o fim desse dia (horário de Brasília).
          </span>
        </div>
      </div>
    </section>
  );
}
