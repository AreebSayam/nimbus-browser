> **Important security warning:** This project operates a remote browser. Do not make it an unrestricted public service. Before allowing access from outside your supervised demo group, enforce outbound network filtering at the VM/container network layer (including loopback, private, link-local, and cloud metadata destinations), add provider-level rate limiting, restrict access, and protect persistent storage. Application URL checks alone do not fully prevent DNS-rebinding/TOCTOU attacks. If you cannot configure these controls, keep the demo local.

# Deploy guide (beginner): Azure for Students server + Vercel website

Backend (browser engine) -> one Ubuntu server on Azure (paid with the free $100 student credit).
Frontend (website)      -> Vercel (free).
Code travels via GitHub (free).

## 0. Accounts you need
1. GitHub account (github.com) - also needed for the GitHub Student Developer Pack.
2. Azure for Students (azure.microsoft.com/free/students) - sign up with your university email. No credit card.
3. Vercel (vercel.com) - "Continue with GitHub".

## 1. Put the project on GitHub (no git knowledge needed)
1. Unzip the project on your PC. You get a folder called nimbus-browser.
2. GitHub -> "+" (top right) -> New repository. Name: nimbus-browser. Public. Do not tick any "Add a README" boxes. Create.
3. Click "uploading an existing file". Open the nimbus-browser folder and drag EVERYTHING INSIDE it
   (backend, frontend, deploy, scripts, Dockerfile, .dockerignore, .gitignore, README.md ...) into the page.
   If GitHub complains about too many files, upload in two batches (e.g. frontend first, then the rest).
4. Click "Commit changes". Check that backend/, frontend/, deploy/ and Dockerfile are visible in the repo.

## 2. Create the Azure server
1. portal.azure.com -> Create a resource -> Virtual machine.
2. Subscription: Azure for Students. Resource group: Create new -> nimbus-rg.
3. VM name: nimbus-vm. Region: pick one near you (if Azure says a size is unavailable, try another region).
4. Image: Ubuntu Server 24.04 LTS (22.04 also fine). Size: any with 4 GB RAM (e.g. Standard_B2s).
5. Authentication: Password. Username: azureuser. Choose a strong password and save it.
6. Inbound ports: tick SSH (22), HTTP (80) and HTTPS (443).
7. Review + create -> Create. Wait for "Deployment complete" -> Go to resource.
8. On the VM page click the Public IP -> "Configuration" -> DNS name label: nimbus-yourname -> Save.
   Your server address is now: nimbus-yourname.<region>.cloudapp.azure.com  (shown on the page).

## 3. Start the backend on the server
1. On your PC open PowerShell and run:  ssh azureuser@YOUR-SERVER-ADDRESS   (type yes, then your password).
2. Run these, one by one (replace YOUR-GITHUB-USERNAME):
   sudo apt-get update && sudo apt-get install -y git
   git clone https://github.com/YOUR-GITHUB-USERNAME/nimbus-browser.git
   cd nimbus-browser/deploy/azure
   bash setup.sh
3. It creates a file called .env and stops. Edit it:  nano .env
   - DOMAIN = your server address (no https://)
   - FRONTEND_ORIGIN = leave for now (you fill it in step 5)
   - APP_USERS = your login accounts, e.g. admin:MyStrongPass9
   - AUTH_SECRET = long random text
   Save in nano: Ctrl+O, Enter, Ctrl+X.
4. Run again:  bash setup.sh   (first build: 5-10 minutes)
5. Check:  open https://YOUR-SERVER-ADDRESS/health/live in a browser. It should show "alive".
   Logs if something is wrong:  sudo docker compose logs --tail 50 backend

## 4. Deploy the website on Vercel
1. vercel.com -> Add New -> Project -> import your nimbus-browser repo.
2. Root Directory: Edit -> choose "frontend". Framework should say Vite.
3. Environment Variables: name VITE_API_URL, value https://YOUR-SERVER-ADDRESS (no slash at the end).
4. Deploy. Copy the website address it gives you (like https://nimbus-browser.vercel.app).

## 5. Connect them
1. SSH into the server again, then:  cd nimbus-browser/deploy/azure && nano .env
2. Set FRONTEND_ORIGIN=https://your-vercel-address (no slash at the end). Save.
3. Apply:  sudo docker compose up -d --force-recreate
4. Open your Vercel address, log in. Test from your phone on mobile data too.

## 6. Looking after it
- Azure credit: Cost Management in the portal shows what is left. To save credit when nobody needs it,
  Stop the VM in the portal ("Stopped (deallocated)") and Start it again before a demo or grading.
- Update the code later: change files on GitHub, then on the server:
  cd ~/nimbus-browser && git pull && cd deploy/azure && sudo docker compose up -d --build
- Change a password: nano .env -> edit APP_USERS -> sudo docker compose up -d --force-recreate
