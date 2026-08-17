RNG — Sistema de Provas com cargos e banco de dados

INICIAR O SISTEMA:
1. Instale o Node.js 22 ou superior.
2. Abra a pasta do projeto em um terminal e execute: node server.js
3. Acesse http://localhost:3000 no navegador. Não abra mais o index.html diretamente.

O arquivo rng-provas.db é criado automaticamente na pasta do projeto. Ele centraliza nomes, e-mails, logins, cargos, provas e resultados. Para que pessoas em dispositivos diferentes usem o mesmo banco, publique esta pasta em uma hospedagem que suporte Node.js e defina a porta disponibilizada pela hospedagem.

REGISTRO DE CONTAS:
- Toda conta criada no cadastro é registrada centralmente com nome, e-mail e data/hora de cadastro.
- Ao abrir o sistema, as contas existentes recebem automaticamente o cargo MEMBRO caso não tenham cargo (backfill). Cargos inválidos também são convertidos para MEMBRO.
- Todo login é registrado separadamente, com data/hora do último login, contador de logins e um evento na tabela central `member_events`.
- A aba Gestão de Cargos mostra o contador central de membros, a data de cadastro e o último login de cada conta, inclusive contas que ainda não fizeram login.
- As áreas de gestão usam uma sessão protegida do servidor. Fechar a sessão impede novas alterações de cargo até que a pessoa faça login novamente.
- Enquanto um Treinador ou Dono estiver na gestão, a lista de membros é atualizada automaticamente e também ao voltar para a aba do sistema.
- Treinador e Dono podem selecionar qualquer conta da lista para aplicar cargo, respeitando as permissões:
  * Treinador -> somente Treinador.
  * Dono -> Membro, Treinador ou Dono.
- Membros não conseguem alterar o próprio cargo.
- Dono Principal: lf1105111@gmail.com. Esse e-mail sempre é DONO, inclusive se for cadastrado pela primeira vez.

RESULTADOS E PROVAS:
- Somente Treinador/Dono veem resultados.
- É possível apagar uma prova e seus resultados pela área de resultados.
- Cada membro faz uma prova uma vez, salvo liberação de nova tentativa.
- Provas têm 10 questões e respostas A/B/C/D definidas por Treinador/Dono.
- O membro precisa marcar uma alternativa para avançar ou finalizar a prova.
- Uma prova criada ou alterada por Treinador/Dono é publicada no banco central e aparece automaticamente para todos os membros cujo level permite realizá-la.
- Quando alguém termina uma prova, o resultado é salvo no banco central e aparece na área de resultados de Treinadores/Donos.

COMO USAR OS CARGOS:
1. Cadastros novos entram como MEMBRO automaticamente.
2. Entre com a conta do Dono Principal. Donos podem atribuir MEMBRO, TREINADOR ou DONO em Gestão de Cargos.
3. TREINADORES só podem conceder TREINADOR e não podem alterar um DONO.
4. MEMBROS não veem nem acessam as áreas restritas.

RECUPERAÇÃO DE SENHA:
1. Na página inicial, a pessoa abre a aba "Recuperar senha", informa o Gmail cadastrado e recebe um código de 6 dígitos.
2. O código expira em 15 minutos e só pode ser tentado 5 vezes. Depois de validado, a senha anterior deixa de funcionar imediatamente.
3. Como alternativa, o Dono pode entrar em Gestão de Cargos, selecionar a pessoa, informar uma senha temporária e usar "Redefinir senha".

CONFIGURAR O ENVIO PELO GMAIL:
1. Na conta Gmail que enviará os códigos, ative a verificação em duas etapas e crie uma "Senha de app".
2. Antes de iniciar o servidor, defina as variáveis de ambiente. No PowerShell:
   $env:GMAIL_USER="seu-gmail@gmail.com"
   $env:GMAIL_APP_PASSWORD="sua-senha-de-app"
   node server.js
3. Não coloque a senha de app dentro dos arquivos do projeto e não a compartilhe. Sem essas variáveis o sistema mostra que a recuperação por e-mail ainda não foi configurada.

MIGRAÇÃO E LIMITES:
- Na primeira abertura pelo servidor, contas deste navegador que já estavam salvas localmente são incluídas no banco.
- Contas que só existem no localStorage de outros computadores/celulares não podem ser coletadas automaticamente; é necessário abrir o site uma vez nesses dispositivos para migrá-las ou pedir que essas pessoas façam login/cadastro novamente.
- Provas e resultados locais existentes são migrados automaticamente quando um Treinador ou Dono entra. Depois disso, provas e resultados ficam no banco central.
