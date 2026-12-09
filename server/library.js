// Biblioteca DEMONSTRATIVA: nomes genéricos e horários de EXEMPLO. Não são horários oficiais do CIn/UFPE.
const SLOTS = [[[0, 2], 480, 600], [[1, 3], 480, 600], [[0, 2], 600, 720], [[1, 3], 600, 720], [[0, 2], 840, 960], [[1, 3], 840, 960], [[2, 4], 960, 1080], [[1, 3], 1020, 1140], [[4], 480, 720], [[4], 840, 1080]];
const COURSES = {
  'Ciência da Computação': [
    ['Introdução à Programação', 'Lógica para Computação', 'Matemática Discreta', 'Cálculo para Computação', 'Comunicação e Expressão'],
    ['Algoritmos e Estruturas de Dados', 'Programação Orientada a Objetos', 'Álgebra Linear', 'Arquitetura de Computadores', 'Estatística'],
    ['Banco de Dados', 'Engenharia de Software', 'Sistemas Operacionais', 'Redes de Computadores', 'Análise de Algoritmos'],
    ['Inteligência Artificial', 'Compiladores', 'Computação Gráfica', 'Interação Humano-Computador', 'Projeto de Software'],
  ],
  'Engenharia da Computação': [
    ['Fundamentos de Programação', 'Cálculo I', 'Física Geral', 'Introdução à Engenharia', 'Química Aplicada'],
    ['Circuitos Digitais', 'Estruturas de Dados', 'Cálculo II', 'Física Experimental', 'Álgebra Linear'],
    ['Sistemas Embarcados', 'Microcontroladores', 'Sinais e Sistemas', 'Redes de Computadores', 'Probabilidade'],
    ['Sistemas de Tempo Real', 'Robótica', 'Processamento de Sinais', 'Engenharia de Software', 'Projeto Integrador'],
  ],
  'Sistemas de Informação': [
    ['Introdução a Sistemas de Informação', 'Programação', 'Matemática para Computação', 'Administração', 'Comunicação'],
    ['Estruturas de Dados', 'Modelagem de Dados', 'Contabilidade', 'Estatística', 'Análise de Sistemas'],
    ['Banco de Dados', 'Desenvolvimento Web', 'Gestão de Projetos', 'Redes', 'Empreendedorismo'],
    ['Governança de TI', 'Mineração de Dados', 'Segurança da Informação', 'Engenharia de Requisitos', 'Projeto de Sistemas'],
  ],
};
export function getLibrary() {
  let n = 0;
  return {
    disclaimer: 'Modelos DEMONSTRATIVOS com horários de exemplo — não são os horários oficiais. Edite livremente antes de adicionar.',
    courses: Object.entries(COURSES).map(([name, periods]) => ({
      name, periods: periods.map((subs, p) => ({ period: p + 1, subjects: subs.map((title, i) => { const [days, start, end] = SLOTS[(n++ * 3 + i) % SLOTS.length]; return { title, days, start, end, place: 'Sala (exemplo)' }; }) })),
    })),
  };
}
