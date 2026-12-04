import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AnexosPdfDaPo,
  corpoDosAnexosDaPo,
  formatMb,
  PO_ANEXOS_ARQUIVO_GRANDE_MENSAGEM,
  PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM,
  PO_ANEXOS_SOMA_GRANDE_MENSAGEM,
  type AnexoPdfDaPo,
} from './AnexosPdfDaPo';

// Arquivos SINTETICOS (nenhum dado real).
const MB = 1024 * 1024;
const pdf = (nome: string, bytes = 100, tipo = 'application/pdf') => new File([new Uint8Array(bytes)], nome, { type: tipo });
const queda = (files: File[]) => ({ dataTransfer: { files, types: ['Files'] } });

function Harness({ desabilitado = false }: { desabilitado?: boolean }) {
  const [anexos, setAnexos] = useState<AnexoPdfDaPo[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  return (
    <div>
      <AnexosPdfDaPo anexos={anexos} onChange={setAnexos} onErro={setErro} desabilitado={desabilitado} />
      {erro && <p role="alert">{erro}</p>}
      <code data-testid="corpo">{JSON.stringify(corpoDosAnexosDaPo(anexos))}</code>
    </div>
  );
}

const entrada = () => screen.getByLabelText('PDF da Ordem de Compra') as HTMLInputElement;
const campo = () => screen.getByText(/Nenhum arquivo selecionado|Adicionar mais PDFs/).closest('label') as HTMLLabelElement;
const lista = () => screen.getByRole('list', { name: 'PDFs anexados' });
const nomes = () => within(lista()).getAllByRole('listitem').map((li) => li.querySelector('.cmp-po__anexo-nome')?.textContent);
const anexar = async (...arquivos: File[]) => {
  fireEvent.change(entrada(), { target: { files: arquivos } });
  await screen.findByRole('list', { name: 'PDFs anexados' });
};

// FileReader falso e deterministico: nao le bytes (o do jsdom conclui depois do teardown e estoura em
// `@exodus/bytes toBase64`, derrubando o vitest com "Unhandled Error"). Dispara `onload` de forma assincrona.
class FileReaderFalso {
  result: string | null = null;
  error: DOMException | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(file: File) {
    setTimeout(() => {
      this.result = `data:application/pdf;base64,${file.name}`;
      this.onload?.();
    }, 0);
  }
}

beforeEach(() => {
  vi.stubGlobal('FileReader', FileReaderFalso);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AnexosPdfDaPo', () => {
  it('o input aceita varios PDFs; escolher 2 lista os dois, com tamanho em MB e "Principal" so no 1o', async () => {
    render(<Harness />);
    expect(entrada().multiple).toBe(true);
    expect(entrada().accept).toBe('application/pdf');

    await anexar(pdf('po.pdf', 440_401), pdf('anexo-2.pdf', 2 * MB));

    expect(nomes()).toEqual(['po.pdf', 'anexo-2.pdf']);
    const itens = within(lista()).getAllByRole('listitem');
    expect(itens[0]!.textContent).toContain('Principal');
    expect(itens[0]!.textContent).toContain('(0,42 MB)');
    expect(itens[1]!.textContent).not.toContain('Principal');
    expect(itens[1]!.textContent).toContain('(2,00 MB)');
    expect(within(itens[0]!).getByRole('button', { name: 'Remover po.pdf' })).toBeTruthy();
  });

  it('mostra o total e a quantidade, com virgula decimal', async () => {
    render(<Harness />);
    await anexar(pdf('po.pdf', 440_401), pdf('anexo-2.pdf', 2 * MB));

    expect(screen.getByText('Total: 2,42 MB de 10 MB')).toBeTruthy();
    expect(screen.getByText('2 de 5 PDFs')).toBeTruthy();
    expect(formatMb(440_401)).toBe('0,42');
  });

  it('soltar 2 PDFs no campo anexa os dois (nao ha mais "um por vez")', async () => {
    render(<Harness />);
    expect(campo().textContent).toContain('Arraste os PDFs para cá ou clique. Até 5 PDFs, 10 MB no total');
    fireEvent.drop(campo(), queda([pdf('um.pdf'), pdf('dois.pdf')]));

    await screen.findByRole('list', { name: 'PDFs anexados' });
    expect(nomes()).toEqual(['um.pdf', 'dois.pdf']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('PDF sem tipo informado pelo sistema (so a extensao) tambem anexa', async () => {
    render(<Harness />);
    fireEvent.drop(campo(), queda([pdf('sem-tipo.pdf', 100, '')]));

    await screen.findByRole('list', { name: 'PDFs anexados' });
    expect(nomes()).toEqual(['sem-tipo.pdf']);
  });

  it('lote com um .txt: erro "Selecione um arquivo PDF." e nada anexado (tudo ou nada)', async () => {
    render(<Harness />);
    fireEvent.change(entrada(), { target: { files: [pdf('ok.pdf'), pdf('a.txt', 10, 'text/plain')] } });

    expect((await screen.findByRole('alert')).textContent).toBe('Selecione um arquivo PDF.');
    expect(screen.queryByRole('list', { name: 'PDFs anexados' })).toBeNull();
  });

  it('o 6o arquivo e recusado com a mensagem de quantidade e a lista fica como estava', async () => {
    render(<Harness />);
    await anexar(pdf('1.pdf'), pdf('2.pdf'), pdf('3.pdf'), pdf('4.pdf'), pdf('5.pdf'));
    expect(nomes()).toHaveLength(5);

    fireEvent.change(entrada(), { target: { files: [pdf('6.pdf')] } });

    expect((await screen.findByRole('alert')).textContent).toBe(PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM);
    expect(nomes()).toHaveLength(5);
  });

  it('lote de 6 de uma vez tambem e recusado inteiro', async () => {
    render(<Harness />);
    fireEvent.change(entrada(), { target: { files: [1, 2, 3, 4, 5, 6].map((n) => pdf(`${n}.pdf`)) } });

    expect((await screen.findByRole('alert')).textContent).toBe(PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM);
    expect(screen.queryByRole('list', { name: 'PDFs anexados' })).toBeNull();
  });

  it('soma acima de 10 MB: mensagem do total, igual a do servidor; arquivo unico acima de 10 MB: mensagem antiga', async () => {
    render(<Harness />);
    expect(PO_ANEXOS_SOMA_GRANDE_MENSAGEM).toBe('Os PDFs somam mais de 10 MB. O limite é de 10 MB no total.');
    expect(PO_ANEXOS_ARQUIVO_GRANDE_MENSAGEM).toBe('O PDF excede o limite de 10MB.');

    fireEvent.change(entrada(), { target: { files: [pdf('grande.pdf', 10 * MB + 1)] } });
    expect((await screen.findByRole('alert')).textContent).toBe(PO_ANEXOS_ARQUIVO_GRANDE_MENSAGEM);

    await anexar(pdf('seis.pdf', 6 * MB));
    fireEvent.change(entrada(), { target: { files: [pdf('cinco.pdf', 5 * MB)] } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(PO_ANEXOS_SOMA_GRANDE_MENSAGEM));
    expect(nomes()).toEqual(['seis.pdf']);
  });

  it('exatamente 10 MB no total passa', async () => {
    render(<Harness />);
    await anexar(pdf('a.pdf', 4 * MB), pdf('b.pdf', 6 * MB));

    expect(nomes()).toEqual(['a.pdf', 'b.pdf']);
    expect(screen.getByText('Total: 10,00 MB de 10 MB')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('o mesmo arquivo (nome e tamanho) escolhido duas vezes fica uma vez so', async () => {
    render(<Harness />);
    await anexar(pdf('po.pdf', 123));
    fireEvent.change(entrada(), { target: { files: [pdf('po.pdf', 123)] } });
    // no mesmo lote tambem
    fireEvent.change(entrada(), { target: { files: [pdf('outro.pdf', 7), pdf('outro.pdf', 7)] } });

    await waitFor(() => expect(nomes()).toEqual(['po.pdf', 'outro.pdf']));
  });

  it('dois lotes seguidos antes do re-render: o limite de 5 vale para a soma e a chave da lista nao repete', async () => {
    const erroDoConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(<Harness />);
      // Sem esperar a leitura nem o re-render entre uma escolha e outra: as duas validam contra o mesmo `anexos`.
      fireEvent.change(entrada(), { target: { files: [pdf('1.pdf'), pdf('2.pdf'), pdf('3.pdf')] } });
      fireEvent.change(entrada(), { target: { files: [pdf('4.pdf'), pdf('5.pdf'), pdf('6.pdf')] } });
      expect(screen.getByRole('alert').textContent).toBe(PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM);

      await screen.findByRole('list', { name: 'PDFs anexados' });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(nomes()).toEqual(['1.pdf', '2.pdf', '3.pdf']);

      // Cabe: 3 + 2 = 5. Um terceiro lote seguido (6o arquivo) e recusado.
      fireEvent.change(entrada(), { target: { files: [pdf('4.pdf'), pdf('5.pdf')] } });
      fireEvent.change(entrada(), { target: { files: [pdf('6.pdf')] } });
      await waitFor(() => expect(nomes()).toHaveLength(5));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(nomes()).toEqual(['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf']);
      expect(screen.getByRole('alert').textContent).toBe(PO_ANEXOS_MUITOS_ARQUIVOS_MENSAGEM);

      const avisoDeChave = erroDoConsole.mock.calls.filter((chamada) => String(chamada[0]).includes('same key'));
      expect(avisoDeChave).toHaveLength(0);
    } finally {
      erroDoConsole.mockRestore();
    }
  });

  it('o mesmo arquivo em dois lotes seguidos entra uma vez so (sem chave repetida)', async () => {
    const erroDoConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(<Harness />);
      fireEvent.change(entrada(), { target: { files: [pdf('a.pdf', 10), pdf('b.pdf', 20)] } });
      fireEvent.change(entrada(), { target: { files: [pdf('b.pdf', 20), pdf('c.pdf', 30)] } });

      await waitFor(() => expect(nomes()).toHaveLength(3));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(nomes()).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
      expect(erroDoConsole.mock.calls.filter((chamada) => String(chamada[0]).includes('same key'))).toHaveLength(0);
    } finally {
      erroDoConsole.mockRestore();
    }
  });

  it('dois lotes seguidos cuja soma passa de 10 MB: o segundo e recusado e o primeiro entra', async () => {
    render(<Harness />);
    fireEvent.change(entrada(), { target: { files: [pdf('seis.pdf', 6 * MB)] } });
    fireEvent.change(entrada(), { target: { files: [pdf('cinco.pdf', 5 * MB)] } });
    expect(screen.getByRole('alert').textContent).toBe(PO_ANEXOS_SOMA_GRANDE_MENSAGEM);

    await screen.findByRole('list', { name: 'PDFs anexados' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(nomes()).toEqual(['seis.pdf']);
  });

  it('Remover: tira o item, anuncia "<nome> removido." e passa o foco ao Remover de quem assumiu a posicao', async () => {
    render(<Harness />);
    await anexar(pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf'));

    fireEvent.click(screen.getByRole('button', { name: 'Remover b.pdf' }));

    expect(nomes()).toEqual(['a.pdf', 'c.pdf']);
    expect(screen.getByRole('status').textContent).toBe('b.pdf removido.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remover c.pdf' }));

    // o ultimo da lista: o foco vai ao anterior
    fireEvent.click(screen.getByRole('button', { name: 'Remover c.pdf' }));
    expect(nomes()).toEqual(['a.pdf']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remover a.pdf' }));
  });

  it('remover o ultimo item leva o foco ao #poFile e a regiao de status continua montada', async () => {
    render(<Harness />);
    await anexar(pdf('a.pdf'));
    expect(screen.getByRole('status')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remover a.pdf' }));

    expect(screen.queryByRole('list', { name: 'PDFs anexados' })).toBeNull();
    expect(document.activeElement).toBe(entrada());
    expect(entrada().id).toBe('poFile');
    expect(screen.getByRole('status').textContent).toBe('a.pdf removido.');
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
  });

  it('remover limpa o erro anterior', async () => {
    render(<Harness />);
    await anexar(pdf('a.pdf'));
    fireEvent.change(entrada(), { target: { files: [pdf('b.txt', 10, 'text/plain')] } });
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('button', { name: 'Remover a.pdf' }));

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('remover o principal promove o seguinte a principal', async () => {
    render(<Harness />);
    await anexar(pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf'));

    fireEvent.click(screen.getByRole('button', { name: 'Remover a.pdf' }));

    expect(nomes()).toEqual(['b.pdf', 'c.pdf']);
    const itens = within(lista()).getAllByRole('listitem');
    expect(itens[0]!.textContent).toContain('Principal');
    expect(itens[1]!.textContent).not.toContain('Principal');
    expect(JSON.parse(screen.getByTestId('corpo').textContent ?? '{}').fileName).toBe('b.pdf');
  });

  it('o mesmo arquivo pode ser escolhido de novo depois de removido (o campo e zerado a cada escolha)', async () => {
    render(<Harness />);
    const arquivo = pdf('a.pdf', 50);
    fireEvent.change(entrada(), { target: { files: [arquivo] } });
    await screen.findByRole('list', { name: 'PDFs anexados' });
    expect(entrada().value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Remover a.pdf' }));
    await anexar(pdf('a.pdf', 50));
    expect(nomes()).toEqual(['a.pdf']);
  });

  it('desabilitado desliga o input, a queda e os botoes Remover', async () => {
    const { rerender } = render(<Harness />);
    await anexar(pdf('a.pdf'), pdf('b.pdf'));

    rerender(<Harness desabilitado />);

    expect(entrada().disabled).toBe(true);
    for (const botao of within(lista()).getAllByRole('button')) {
      expect((botao as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.drop(campo(), queda([pdf('c.pdf')]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(nomes()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('queda de arquivos faz o destaque de "arrastando" e some ao soltar', () => {
    render(<Harness />);
    const label = campo();

    fireEvent.dragEnter(label, queda([pdf('a.pdf')]));
    expect(label.className).toContain('cmp-po__arquivo--arrastando');

    fireEvent.drop(label, queda([pdf('a.pdf')]));
    expect(label.className).not.toContain('cmp-po__arquivo--arrastando');
  });
});

describe('corpoDosAnexosDaPo', () => {
  const anexo = (nome: string, tamanho: number): AnexoPdfDaPo => ({
    chave: `${nome}:${tamanho}`,
    fileName: nome,
    fileSize: tamanho,
    contentBase64: `data:application/pdf;base64,${nome}`,
  });

  it('com 1 arquivo o corpo e o de sempre, SEM a chave extraAttachments', () => {
    const corpo = corpoDosAnexosDaPo([anexo('po.pdf', 10)]);

    expect(corpo).toEqual({
      fileName: 'po.pdf',
      contentBase64: 'data:application/pdf;base64,po.pdf',
      fileType: 'application/pdf',
      fileSize: 10,
    });
    expect('extraAttachments' in corpo).toBe(false);
  });

  it('com 3 arquivos tem 2 extras e o principal e o 1o', () => {
    const corpo = corpoDosAnexosDaPo([anexo('po.pdf', 10), anexo('a.pdf', 20), anexo('b.pdf', 30)]);

    expect(corpo.fileName).toBe('po.pdf');
    expect(corpo.fileSize).toBe(10);
    expect(corpo.extraAttachments).toEqual([
      { fileName: 'a.pdf', contentBase64: 'data:application/pdf;base64,a.pdf', fileType: 'application/pdf', fileSize: 20 },
      { fileName: 'b.pdf', contentBase64: 'data:application/pdf;base64,b.pdf', fileType: 'application/pdf', fileSize: 30 },
    ]);
  });
});
