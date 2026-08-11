RNG — Sistema de Provas v8

REGISTRO DE CONTAS:
- Toda conta criada no cadastro é registrada com nome e e-mail.
- Contas antigas também são migradas para o registro.
- Todo login é registrado com data/hora do último login e contador de logins.
- A aba Gestão de Cargos mostra todas as contas identificadas, mesmo que ainda não tenham feito login depois do cadastro.
- Treinador e Dono podem selecionar qualquer conta da lista para aplicar cargo, respeitando as permissões:
  * Treinador -> somente Treinador.
  * Dono -> Membro, Treinador ou Dono.
- Membros não conseguem alterar o próprio cargo.
- Dono Principal: lf1105111@gmail.com.

RESULTADOS E PROVAS:
- Somente Treinador/Dono veem resultados.
- É possível apagar uma prova e seus resultados pela área de resultados.
- Cada membro faz uma prova uma vez, salvo liberação de nova tentativa.
- Provas têm 10 questões e respostas A/B/C/D definidas por Treinador/Dono.

NOTA:
Esta versão usa localStorage. Para uso real com o site RNG, o registro de contas, login, cargos e permissões deve ser sincronizado com o backend/API para que todos os dispositivos compartilhem os mesmos dados.
