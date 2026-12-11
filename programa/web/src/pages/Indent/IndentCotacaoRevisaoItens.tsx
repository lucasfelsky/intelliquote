import { useId, type KeyboardEvent } from 'react';
import { Icon } from '@/components/icons';
import type { IndentProductOption } from '@/services/indent';
import type { IndentQuoteDetail } from '@/services/indentQuotes';
import { formatPricePerKg, formatQuantityKg } from './indentCotacao';
import {
  MAX_ITENS_REVISAO,
  MAX_MOTIVO,
  alternarRemocao,
  atualizarLinha,
  contarSituacoes,
  linhaNova,
  linhasAtivas,
  mudarMotivo,
  removidaComMesmoNome,
  restaurarNoLugar,
  situacaoDaLinha,
  textoResumo,
  type ErrosRevisao,
  type LinhaRevisao,
  type RascunhoRevisao,
  type SituacaoRevisao,
} from './indentRevisao';

// IQ Indent: editor dos itens da REVISAO (R2+ em rascunho), no lugar da tabela de leitura da gaveta. A cotacao e do fornecedor: a quantidade
// editada vale so nesta revisao (nao altera a solicitacao, a revisao anterior nem outros fornecedores). O estado do rascunho mora na gaveta
// (os botoes do rodape precisam saber se ha mudanca nao salva); aqui so se desenha e se edita.

const CHIP: Record<SituacaoRevisao, { classe: string; rotulo: string }> = {
  mantido: { classe: 'indent-tag indent-tag--ok', rotulo: 'Mantido' },
  alterado: { classe: 'indent-tag indent-tag--manual', rotulo: 'Alterado: qtd.' },
  removido: { classe: 'indent-tag indent-tag--lock', rotulo: 'Removido' },
  novo: { classe: 'indent-tag indent-tag--pd', rotulo: 'Novo' },
};

interface Props {
  quote: IndentQuoteDetail;
  rascunho: RascunhoRevisao;
  onChange: (rascunho: RascunhoRevisao) => void;
  erros: ErrosRevisao;
  produtos: IndentProductOption[];
  pendente: boolean;
}

// Enter nao pode enviar o formulario inteiro da gaveta (marcar como enviada): nos campos do editor nao faz nada.
function semEnviar(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter') event.preventDefault();
}

export default function IndentCotacaoRevisaoItens({ quote, rascunho, onChange, erros, produtos, pendente }: Props) {
  const base = useId();
  const anterior = `R${quote.revision - 1}`;
  const atual = `R${quote.revision}`;
  const ativas = linhasAtivas(rascunho).length;
  const resumo = textoResumo(contarSituacoes(rascunho));

  return (
    <section className="indent-itens-precos">
      <div className="indent-painel__cabeca">
        <h2>Itens da revisão</h2>
        <button
          type="button"
          className="ghost-button"
          disabled={pendente || ativas >= MAX_ITENS_REVISAO}
          onClick={() => onChange(linhaNova(rascunho))}
        >
          <Icon name="plus" size={15} strokeWidth={2.4} />
          Adicionar item
        </button>
      </div>

      <div className="indent-tabela-caixa">
        <div className="table-wrapper">
          <table className="table indent-tabela">
            <thead>
              <tr>
                <th>Produto</th>
                <th className="indent-num">Qtd. {anterior}</th>
                <th className="indent-num">Qtd. {atual}</th>
                <th className="indent-num">Preço {anterior} (FOB/CFR)</th>
                <th>Situação</th>
                <th>
                  <span className="sr-only">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rascunho.linhas.map((linha) => (
                <LinhaItem
                  key={linha.chave}
                  idBase={`${base}-${linha.chave}`}
                  linha={linha}
                  erro={erros.linhas[linha.chave] ?? null}
                  listaId={`${base}-produtos`}
                  pendente={pendente}
                  onNome={(nome) => onChange(atualizarLinha(rascunho, linha.chave, { nome }))}
                  onQtd={(qtd) => onChange(atualizarLinha(rascunho, linha.chave, { qtd }))}
                  onAlternar={() => onChange(alternarRemocao(rascunho, linha.chave))}
                  sugestao={sugestaoDeRestaurar(rascunho, linha.chave, onChange)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <datalist id={`${base}-produtos`}>
        {produtos
          .filter((produto) => produto.isActive)
          .map((produto) => (
            <option key={produto.id} value={produto.name} />
          ))}
      </datalist>

      {erros.geral && (
        <p className="field-error" role="alert">
          {erros.geral}
        </p>
      )}

      <p className="field-hint" aria-live="polite" data-testid="rev-resumo">
        {resumo}
      </p>

      <div className="field">
        <label className="field-label" htmlFor={`${base}-motivo`}>
          Motivo da alteração (opcional)
        </label>
        <input
          id={`${base}-motivo`}
          className="input"
          maxLength={MAX_MOTIVO}
          placeholder="E.g.: volume reduced to 8,000 kg"
          value={rascunho.motivo}
          readOnly={pendente}
          aria-invalid={erros.motivo ? true : undefined}
          aria-describedby={erros.motivo ? `${base}-motivo-dica ${base}-motivo-erro` : `${base}-motivo-dica`}
          onChange={(event) => onChange(mudarMotivo(rascunho, event.target.value))}
          onKeyDown={semEnviar}
        />
        <p className="field-hint" id={`${base}-motivo-dica`}>
          Vai para o fornecedor no e-mail e no portal. Escreva em inglês e sem citar o cliente.
        </p>
        {erros.motivo && (
          <p id={`${base}-motivo-erro`} className="field-error" role="alert">
            {erros.motivo}
          </p>
        )}
      </div>
    </section>
  );
}

// Linha nova com o nome de um item retirado desta revisao: oferece restaurar o original em vez de duplicar.
function sugestaoDeRestaurar(rascunho: RascunhoRevisao, chave: string, onChange: (rascunho: RascunhoRevisao) => void) {
  const removida = removidaComMesmoNome(rascunho, chave);
  return removida ? { nome: removida.nome, onRestaurar: () => onChange(restaurarNoLugar(rascunho, chave, removida.chave)) } : undefined;
}

interface LinhaProps {
  idBase: string;
  linha: LinhaRevisao;
  erro: { campo: 'nome' | 'qtd'; mensagem: string } | null;
  listaId: string;
  pendente: boolean;
  onNome: (nome: string) => void;
  onQtd: (qtd: string) => void;
  onAlternar: () => void;
  sugestao?: { nome: string; onRestaurar: () => void };
}

function LinhaItem({ idBase, linha, erro, listaId, pendente, onNome, onQtd, onAlternar, sugestao }: LinhaProps) {
  const situacao = situacaoDaLinha(linha);
  const chip = CHIP[situacao];
  const erroNome = erro?.campo === 'nome' ? erro.mensagem : null;
  const erroQtd = erro?.campo === 'qtd' ? erro.mensagem : null;
  const nomeAcao = linha.nome.trim() === '' ? 'item novo' : linha.nome;
  const rotuloAcao = !linha.removida ? 'Remover' : linha.origem === 'anterior' ? 'Restaurar' : 'Desfazer';

  return (
    <tr>
      <td>
        {linha.origem === 'novo' ? (
          <>
            <label className="sr-only" htmlFor={`${idBase}-nome`}>
              Produto do item novo
            </label>
            <input
              id={`${idBase}-nome`}
              className="input indent-desc"
              list={listaId}
              placeholder="Digite o item"
              value={linha.nome}
              readOnly={pendente}
              aria-invalid={erroNome ? true : undefined}
              aria-describedby={erroNome ? `${idBase}-nome-erro` : undefined}
              onChange={(event) => onNome(event.target.value)}
              onKeyDown={semEnviar}
            />
            {erroNome && (
              <p id={`${idBase}-nome-erro`} className="field-error" role="alert">
                {erroNome}
              </p>
            )}
            {sugestao && (
              <p className="field-hint">
                &quot;{sugestao.nome}&quot; foi removido desta revisão.{' '}
                <button type="button" className="ghost-button" disabled={pendente} onClick={sugestao.onRestaurar}>
                  Restaurar
                </button>
              </p>
            )}
          </>
        ) : (
          <div className="indent-cell-main">
            {linha.removida ? <del>{linha.nome}</del> : <span>{linha.nome}</span>}
            {linha.isFree ? (
              <span className="indent-tag indent-tag--manual">Item livre</span>
            ) : (
              <span className="indent-cell-sub">{linha.cas ? `CAS ${linha.cas}` : 'sem CAS'}</span>
            )}
          </div>
        )}
      </td>
      <td className="indent-num">{linha.qtdAnterior === null ? '—' : `${formatQuantityKg(linha.qtdAnterior)} kg`}</td>
      <td className="indent-num">
        {linha.removida ? (
          <del>{linha.qtd} kg</del>
        ) : (
          <>
            <label className="sr-only" htmlFor={`${idBase}-qtd`}>
              {`Quantidade (kg) de ${nomeAcao}`}
            </label>
            <input
              id={`${idBase}-qtd`}
              className="input indent-preco"
              inputMode="decimal"
              placeholder="Qtd. (kg)"
              value={linha.qtd}
              readOnly={pendente}
              aria-invalid={erroQtd ? true : undefined}
              aria-describedby={erroQtd ? `${idBase}-qtd-erro` : undefined}
              onChange={(event) => onQtd(event.target.value)}
              onKeyDown={semEnviar}
            />
            {erroQtd && (
              <p id={`${idBase}-qtd-erro`} className="field-error" role="alert">
                {erroQtd}
              </p>
            )}
          </>
        )}
      </td>
      <td className="indent-num">
        {linha.fobAnterior === null && linha.cfrAnterior === null ? (
          '—'
        ) : (
          <span className="indent-mono">
            {formatPricePerKg(linha.fobAnterior)} / {formatPricePerKg(linha.cfrAnterior)}
          </span>
        )}
      </td>
      <td>
        <span className={chip.classe}>{chip.rotulo}</span>
      </td>
      <td className="indent-acao">
        <button type="button" className="ghost-button" disabled={pendente} aria-label={`${rotuloAcao} ${nomeAcao}`} onClick={onAlternar}>
          {rotuloAcao}
        </button>
      </td>
    </tr>
  );
}
