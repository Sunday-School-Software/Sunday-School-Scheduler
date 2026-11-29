# Deployment guide

How to put the app on a server in AWS, keep it running, and take it down. To run it on your own machine instead, see the [quick start](setup.md).

## Sections

1. [Create the table and user pool in AWS](#create-the-table-and-user-pool-in-aws), for development or production
2. [Create the server](#create-the-server), the EC2 instance the app runs on, its domain, HTTPS and email, with Terraform; how to rebuild it, stop it, what it costs, and how to tear it down
3. [Deploy the app](#deploy-the-app) to the server with one command, and read the API's logs
4. [When things go wrong](#when-things-go-wrong)

The commands below start from the root of the repository unless they say otherwise. They need the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), signed in to the AWS account (for example with `aws configure` or `aws login`, or `AWS_PROFILE` and `AWS_REGION`), and the API's packages (`npm install` in `api/`, as in the [quick start](setup.md#steps)).

## Create the table and user pool in AWS

The same commands that make the table and the user pool locally make them in AWS when `DYNAMODB_ENDPOINT` and `COGNITO_ENDPOINT` aren't set. They read `api/.env` too, and after the quick start it sets both to the local containers, so the commands below set them to nothing first (`DYNAMODB_ENDPOINT=` and `COGNITO_ENDPOINT=`): a variable set in the shell, even to nothing, wins over the file. The [development guide](development.md) explains what each command creates, the settings it reads, and why running it again is safe.

### Which environment is which

Each environment gets its own table and pool, with the same name:

| Environment | Table and pool name | Where |
|---|---|---|
| Your machine, without AWS | `sunday-school-dev` | DynamoDB Local and cognito-local |
| Development and the demo | `sunday-school-dev` | AWS |
| Production | `sunday-school-prod` | AWS |

Use the same name for the pool and the table of an environment, so each Cognito user's ID matches a Person in that environment's table. Make the production table and pool before you [create the server](#create-the-server): their IDs go in `infra/terraform.tfvars`, not `api/.env`, and [deploying](#deploy-the-app) gives them to the API on the server.

### The DynamoDB table

You need AWS credentials allowed to call `dynamodb:DescribeTable` and `dynamodb:CreateTable`, and a region. Then:

```sh
cd api
DYNAMODB_ENDPOINT= DYNAMODB_TABLE=sunday-school-dev npm run db:create
```

Use `sunday-school-prod` for production. The table uses on-demand billing, so an idle development table costs nothing (see [Billing](data-model.md#billing)).

### The Cognito user pool

You need AWS credentials allowed to call `cognito-idp:ListUserPools`, `cognito-idp:DescribeUserPool`, `cognito-idp:CreateUserPool`, `cognito-idp:ListUserPoolClients`, `cognito-idp:DescribeUserPoolClient` and `cognito-idp:CreateUserPoolClient`, and a region. Create the pool in the same region as the table. Then:

```sh
cd api
COGNITO_ENDPOINT= COGNITO_USER_POOL_NAME=sunday-school-dev npm run cognito:create
```

It prints the IDs and the region. **Checkpoint:** the pool ID starts with the region, such as `us-east-1_`, and the last line is `AWS_REGION=...`. A pool ID starting with `local_` and a last line of `COGNITO_ENDPOINT=...` mean it went to cognito-local instead: check that the command starts with `COGNITO_ENDPOINT=`. For development, put them in `api/.env` (see [Where the IDs go](development.md#where-the-ids-go)), without `DYNAMODB_ENDPOINT` and `COGNITO_ENDPOINT`. For production, keep them for `infra/terraform.tfvars` (see [Create it](#create-it)). The development pool stays within [Cognito's free tier](https://aws.amazon.com/cognito/pricing/).

Until SES is set up (Milestone 2), the pool sends verification emails through Cognito's built-in sender, which sends at most 50 emails a day.

To delete a pool you no longer need, first turn off its deletion protection in the Cognito console.

## Create the server

In production, the app runs on one EC2 instance (see [the design](design.md#hosting)). The [Terraform](https://developer.hashicorp.com/terraform) config in `infra/` creates it, along with:

- **An IAM role** that can read and write items in the app's table and its indexes, and nothing else in DynamoDB. The API gets its AWS access from this role, so no AWS keys go on the instance. It can also send email from the app's domain through SES, and do nothing else in SES. The role also has the five permissions [Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html) needs to give you a shell.
- **A security group** that lets in only HTTP (port 80) and HTTPS (port 443), from anywhere. Port 22 is closed, so there's no SSH. You get a shell through Session Manager instead.
- **An Elastic IP**, a fixed public address for the domain. It stays the same when the instance is rebuilt.
- **A DNS record** in Route 53 that points the app's domain at the Elastic IP.
- **An SES identity** for the domain, so the app can send email from it, and the three DKIM records in Route 53 that SES uses to verify the domain and sign its email. Mail servers check that signature, so the app's email is less likely to land in spam.

On its first boot, the instance installs Node.js 22, the version CI tests the API with, and [Caddy](https://caddyserver.com/docs/), the web server in front of the app. `user-data.sh` downloads a pinned Caddy release from GitHub, checks it against the release's SHA-512 checksum, and installs `infra/Caddyfile` as Caddy's config. That config:

- serves the UI's built bundle from `/srv/sunday-school/web`. Any path that isn't a file there, such as `/dashboard`, gets `index.html`, so refreshing a page or opening a link to it shows the app instead of a 404.
- forwards every request under `/api` to the API on port 3000, with the path unchanged.
- gets an HTTPS certificate for the domain from Let's Encrypt, renews it on its own, and redirects HTTP to HTTPS.

Putting the app on the server is a separate step, [Deploy the app](#deploy-the-app). Until then, the site answers with a 404.

### What you need

- [Terraform](https://developer.hashicorp.com/terraform/install) 1.10 or later. Run `terraform version` to check.
- The [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), signed in with credentials that can manage EC2 instances, security groups, Elastic IPs, IAM roles and instance profiles, Route 53 records, and SES identities, read SSM parameters, and create an S3 bucket. The config sets its own region (below), so your CLI's default region doesn't matter to it.
- The [Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html) for the AWS CLI, to open a shell on the instance.
- The production table, made with `DYNAMODB_ENDPOINT= DYNAMODB_TABLE=sunday-school-prod npm run db:create` (see [The DynamoDB table](#the-dynamodb-table)) in the region you'll use for the server. The role only allows a table in its own region.
- The production user pool, made with `COGNITO_ENDPOINT= COGNITO_USER_POOL_NAME=sunday-school-prod npm run cognito:create` in the table's region (see [The Cognito user pool](#the-cognito-user-pool)). Keep the two IDs it prints for step 1 below.

### Make the state bucket (once per AWS account)

Terraform keeps its record of what it created, its *state*, in an S3 bucket. That way anyone with access to the AWS account can change or rebuild the server, not only the machine that created it. Bucket names are shared across all of AWS, so this one includes your account ID. Make it in the table's region, such as `us-east-1`:

```sh
export AWS_REGION=us-east-1   # the table's region
BUCKET="sunday-school-terraform-$(aws sts get-caller-identity --query Account --output text)"
aws s3api create-bucket --bucket "$BUCKET"
aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
```

In any region other than `us-east-1`, add `--create-bucket-configuration LocationConstraint="$AWS_REGION"` to `create-bucket`. Versioning keeps every earlier state, so you can go back to one if an apply goes wrong. New buckets block public access by default.

Never commit a state file. The repository is public, and state lists the account's IDs. `infra/.gitignore` already leaves state files out.

### Create it

1. Copy the example settings. Set `domain` to the app's domain and `hosted_zone` to its hosted zone, check that `table_name` is the production table and `region` is its region, and set `cognito_user_pool_id` and `cognito_client_id` to the production pool's `COGNITO_USER_POOL_ID` and `COGNITO_CLIENT_ID`:

   ```sh
   cd infra
   cp terraform.tfvars.example terraform.tfvars
   ```

   `terraform.tfvars` stays out of the repository, like `api/.env`. It holds the API's production settings, which a deploy copies to the server, so the repository never does. The server's role, security group and instance are named after the table, such as `sunday-school-prod-server`. Every Terraform command uses the `region` set here, whatever `AWS_REGION` your shell has, so a later apply from another terminal can't build a second server in another region.

2. Connect Terraform to the state bucket (`BUCKET` from the step above). Do this once per clone:

   ```sh
   terraform init -backend-config="bucket=$BUCKET" -backend-config="region=$AWS_REGION"
   ```

3. Look at what it will create, then create it:

   ```sh
   terraform plan
   terraform apply
   # Apply complete! Resources: 25 added, 0 changed, 0 destroyed.
   #
   # Outputs:
   #
   # api_env = <<EOT
   # AWS_REGION=us-east-1
   # ...
   # EOT
   # instance_id = "i-0123456789abcdef0"
   # public_ip = "203.0.113.10"
   # region = "us-east-1"
   # release_bucket = "sunday-school-prod-server-releases-123456789012"
   # role_name = "sunday-school-prod-server"
   # url = "https://scheduler.example.org"
   ```

   **Checkpoint:** the apply ends with the seven outputs. `terraform output` prints them again at any time.

4. Wait about two minutes for the instance to boot and install Node.js and Caddy, then open a shell on it and check:

   ```sh
   aws ssm start-session --target "$(terraform output -raw instance_id)"
   # on the instance:
   node --version
   # v22...
   systemctl is-active caddy
   # active
   exit
   ```

   The AWS CLI uses `AWS_REGION` or its own default region, not Terraform's, so in a new terminal add `--region` with the server's region if they differ.

   **Checkpoint:** `node --version` prints a version starting with `v22`, and `systemctl is-active caddy` prints `active`. The shell runs as `ssm-user`, which can use `sudo`. If either printed nothing or an error, `sudo cat /var/log/cloud-init-output.log` shows what happened at boot.

5. Check that the domain answers over HTTPS. Caddy gets its certificate within a minute or two of starting:

   ```sh
   DOMAIN=scheduler.example.org   # the domain in terraform.tfvars
   curl -sI "http://$DOMAIN" | grep -i -e '^HTTP' -e '^location'
   # HTTP/1.1 308 Permanent Redirect
   # Location: https://scheduler.example.org/
   curl -sI "https://$DOMAIN" | head -1
   # HTTP/2 404
   ```

   **Checkpoint:** HTTP redirects to HTTPS, and the HTTPS request gets an answer without a certificate error. The 404 is expected until you [deploy the app](#deploy-the-app), and until then `/api` requests get a 502. If the HTTPS request fails, run `sudo journalctl -u caddy --no-pager | tail -20` on the instance: an error that mentions `challenge` usually means the DNS record doesn't point at the instance yet. `dig +short "$DOMAIN"` should print the `public_ip` output. Caddy keeps retrying on its own.

6. Check that SES has verified the domain. It does that on its own once it finds the DKIM records, usually within a few minutes:

   ```sh
   aws sesv2 get-email-identity --email-identity "$DOMAIN" \
     --query '[VerifiedForSendingStatus, DkimAttributes.Status]' --output text
   # True	SUCCESS
   ```

   **Checkpoint:** it prints `True` and `SUCCESS`. While it prints `False` and `PENDING`, SES is still looking for the records. It keeps looking for 72 hours, then gives up and prints `FAILED`. If that happens, check that the records resolve (`terraform state show 'aws_route53_record.dkim[0]'` shows one record's name, and `dig +short CNAME <name>` should print a value ending in `dkim.amazonses.com`), then run `terraform apply -replace=aws_sesv2_email_identity.app` to start again with a new identity.

Running `terraform apply` again is safe. If nothing in `infra/` has changed, it says `No changes`. Terraform also puts back anything changed outside it. For example, it removes a policy someone added to the role in the console.

### Leave the SES sandbox (once per AWS account)

A new AWS account's SES is in the *sandbox*. There it sends only to addresses verified in SES, and at most 200 emails a day, so teachers and leaders wouldn't get the app's email. Production access lifts both limits. AWS grants it to the whole account, but separately in each region, so it's needed once in the server's region. To see whether the account has it:

```sh
aws sesv2 get-account --query ProductionAccessEnabled
# true
```

If it prints `false`, ask for it, either with the **Request production access** button in the SES console or with this command, which asks the same questions:

```sh
aws sesv2 put-account-details --production-access-enabled --mail-type TRANSACTIONAL \
  --website-url "https://$DOMAIN" --contact-language EN \
  --use-case-description "Notifications for a ward's Sunday School schedule: a teacher gets an email when they're assigned a class, and leaders get one when a teacher responds. Only people the ward adds to the app get email."
```

AWS answers by email to the account's address, usually within a day. If it asks for more detail, reply to that email. Test the app's email only after AWS grants it: in the sandbox, SES also checks the server's permission to send to each recipient's identity, and the role is allowed only the domain, so even verified addresses get an `AccessDenied` error.

### Rebuild the instance

The instance holds no data, so you can replace it whenever it misbehaves. To replace it:

```sh
terraform apply -replace=aws_instance.server
```

The new instance boots from the newest Amazon Linux 2023 image and gets the same Elastic IP. The app is down for a few minutes while this runs, so don't do it on a Sunday morning. Terraform doesn't move to a newer image on its own. It keeps the instance until you replace it.

A new instance has Node.js and Caddy but not the app, so [deploy](#deploy-the-app) once it has booted.

Each new instance gets a new certificate, and Let's Encrypt [issues at most 5](https://letsencrypt.org/docs/rate-limits/) for the same domain in a week. Rebuilding more often than that leaves the site without HTTPS until the week is up.

Changing `infra/user-data.sh`, `infra/Caddyfile` or `domain` also replaces the instance on the next apply, because the script that installs them runs only on an instance's first boot. Anyone who can view the instance in AWS can read that script, so never put a secret in it.

### Stop it when nobody needs the app

`running` in `terraform.tfvars` starts and stops the instance. To stop it, set `running = false` and apply:

```sh
terraform apply
# Apply complete! Resources: 0 added, 1 changed, 0 destroyed.
```

A stopped instance keeps its disk, Elastic IP and certificate, so nothing else changes. Set `running = true` and apply again to start it. The app is back about a minute later. While it's stopped, the app is down for everyone, including teachers who click a link in an email, so keep it running while the ward uses the app.

Change the setting in `terraform.tfvars`, not with `-var` on the command line: the next apply without `-var` would flip it back. Keep `running = true` when the instance is created or replaced, so it can finish installing Node.js and Caddy on its first boot. The install runs only once, so stopping the instance partway through leaves it without them, and the site down, until it's replaced.

### What it costs

At on-demand prices in `us-east-1`, for an account outside the free tier:

| | Running all month | Stopped all month |
|---|---|---|
| `t3.micro` instance | about $7.60 | $0 |
| Elastic IP (AWS charges for every public IPv4 address) | about $3.65 | about $3.65 |
| 8 GB disk | about $0.65 | about $0.65 |
| Route 53 hosted zone | $0.50 | $0.50 |
| Email through SES ($0.10 per 1,000) | a few cents | $0 |
| **Total** | **about $12.40** | **about $4.80** |

A partial month costs in proportion, so running it only for the weeks the ward uses the app costs a few dollars. `t3.micro` is free-tier eligible, so an account still in its free tier pays little or nothing. The state bucket, the release bucket and the DNS queries cost a few cents at most. Registering the domain is billed separately, once a year. To stop all charges except the hosted zone's and the domain's, tear the server down (below).

### Tear it down

The Elastic IP is protected, so `terraform destroy` stops with an error instead of giving the address away. To delete everything on purpose, remove the `lifecycle { prevent_destroy = true }` block from `aws_eip.server` in `infra/server.tf`, then run `terraform destroy`. The address is gone for good after that. `terraform destroy` also deletes the domain's DNS record and its SES identity, and the next `terraform apply` creates them again: the record points at the new address, and SES verifies the domain again (step 6 of [Create it](#create-it)). It deletes the release bucket too, releases and all, since every release can be built again. The account keeps its production access. The table, the user pool, the state bucket, the domain and its hosted zone aren't affected.

## Deploy the app

One command builds the UI and the API from `main` and installs them on the server:

```sh
infra/deploy.sh
```

Run it from the repository's root folder. If you're still in `infra/` from [Create the server](#create-the-server), run `cd ..` first. It takes a few minutes, most of it building.

### What you need

- The server, from [Create the server](#create-the-server), with `terraform init` run in this clone. The deploy reads the server's ID, region and bucket from Terraform's outputs, and the API's production settings from `terraform.tfvars` (through the `api_env` output).
- Node.js (see [Before you start](setup.md#before-you-start)), to build the app on your machine.
- The AWS CLI, signed in with credentials that can call `ec2:DescribeInstances`, `s3:PutObject` on the `release_bucket` output's bucket, and `ssm:SendCommand` and `ssm:GetCommandInvocation` for the instance and the `AWS-RunShellScript` document.
- The instance running (`running = true`).

A server created before deploys existed needs two more settings first. Add `cognito_user_pool_id` and `cognito_client_id`, the production pool's IDs, to `infra/terraform.tfvars` (see `terraform.tfvars.example`), then run `terraform apply` in `infra/`. Until you add them, every `terraform plan` and `apply` stops with `No value for required variable`. The apply adds the release bucket and the role's two new policies.

### Ship it

```sh
infra/deploy.sh
# Building origin/main (20261121T183000Z-8060132)
# ...
# Installing 20261121T183000Z-8060132 on i-0123456789abcdef0
# Installing the API's packages
# Installed 20261121T183000Z-8060132
# Deployed 20261121T183000Z-8060132 to https://scheduler.example.org (https://scheduler.example.org/api/health answered 200)
```

**Checkpoint:** the last line says `/api/health answered 200`. Open the app's address in a browser and sign in.

`infra/deploy.sh <ref>` ships another branch, tag or commit instead, such as `infra/deploy.sh origin/sign-up`. Either way it builds the commit, not your working tree, so uncommitted changes never reach the server. To go back to an earlier version, deploy its commit.

What it does:

1. Fetches from GitHub and copies the commit into a temporary folder with `git archive`.
2. Runs `npm ci` and `npm run build` in `api/` and `web/` there.
3. Packs the built API, the built UI, `infra/install-release.sh`, `infra/sunday-school-api.service` and the API's settings into one file, and uploads it to the release bucket. The bucket deletes releases after 30 days.
4. Uses Systems Manager [Run Command](https://docs.aws.amazon.com/systems-manager/latest/userguide/run-command.html) to have the instance download the release into `/srv/sunday-school/releases/<id>` and run its `install-release.sh` as root. That script installs the API's packages (without development ones), writes the settings to `/etc/sunday-school/api.env`, installs and enables the `sunday-school-api` systemd service, points `/srv/sunday-school/api` and `/srv/sunday-school/web` at the new release, and restarts the API.
5. Waits for the instance to answer `http://localhost:3000/api/health`, then checks `https://<domain>/api/health` from your machine.

systemd starts the API when the instance boots and starts it again 5 seconds after it crashes, so it comes back on its own. Caddy reads the UI from `/srv/sunday-school/web`, so the new UI is live as soon as the link moves. The instance keeps only the release that's running.

The settings in `/etc/sunday-school/api.env` are `AWS_REGION`, `DYNAMODB_TABLE`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `EMAIL_FROM` (`no-reply@` and your `domain`), `APP_URL` (`https://` and your `domain`, which the emails link to), `PORT=3000` (the port the Caddyfile forwards to) and `NODE_ENV=production`. To change one, change `terraform.tfvars`, run `terraform apply`, and deploy again. There are no AWS keys: the API calls DynamoDB and SES with the instance's role, and its Cognito calls (sign-in, sign-up, sign-out) don't need AWS credentials.

### If a deploy fails

If the new API doesn't answer its health check within 30 seconds, `install-release.sh` prints its last 30 log lines, puts the previous release back, restarts it, and the deploy stops with an error. The app keeps running the version it had. Fix the problem, push it, and deploy again. On the very first deploy there's nothing to go back to, so the site's `/api` stays down until a deploy works.

A deploy that fails before the install (a build error, or AWS refusing a call) changes nothing on the server.

### Read the API's logs

The API's output goes to the systemd journal. Open a shell on the instance (see step 4 of [Create it](#create-it)), then:

```sh
sudo journalctl -u sunday-school-api -n 50 --no-pager   # the last 50 lines
sudo journalctl -u sunday-school-api -f                 # follow new lines; Ctrl+C to stop
sudo journalctl -u sunday-school-api --since "1 hour ago"
systemctl status sunday-school-api                      # running or not, and since when
```

The API logs each failed request with what went wrong, as it does locally (see [When things go wrong](development.md#when-things-go-wrong)). The journal also shows each restart after a crash.

## When things go wrong

For problems running the app on your machine, see the quick start's [When a step fails](setup.md#when-a-step-fails) and the development guide's [When things go wrong](development.md#when-things-go-wrong).

- **`terraform init` says the S3 bucket does not exist.** Make the [state bucket](#make-the-state-bucket-once-per-aws-account) first, and check that `BUCKET` and `AWS_REGION` in your shell match it. They're shell variables, so a new terminal needs them set again.
- **`terraform apply` fails with `EntityAlreadyExists` for the role or instance profile.** The server already exists, but this Terraform can't see its state, usually because `terraform init` was given a different bucket. Run `terraform init -reconfigure` with the right bucket. Don't delete the existing role to get past the error.
- **`aws ssm start-session` says `SessionManagerPlugin is not found`.** Install the [Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html) and open a new terminal.
- **`infra/deploy.sh` says it couldn't read a Terraform output.** Terraform's own error is printed just above it. If it mentions credentials or an expired session, sign the AWS CLI in again. If it asks for `terraform init`, run step 2 of [Create it](#create-it) in this clone. If it says the output isn't found, the server hasn't been applied since deploys were added (see [What you need](#what-you-need-1)). Then deploy again.
- **`infra/deploy.sh` says the server is `stopped`.** Set `running = true` in `terraform.tfvars`, run `terraform apply`, wait a minute, and deploy again.
- **`infra/deploy.sh` stops at `send-command` with `InvalidInstanceId`.** The instance's agent hasn't checked in with Systems Manager, usually because it has just started. Wait a minute and try again.
- **`infra/deploy.sh` says another deploy is running on the server.** Someone else's deploy, or one you stopped with Ctrl+C, is still installing. Wait a few minutes and deploy again.
- **`aws ssm start-session` says `TargetNotConnected`.** The instance hasn't finished booting, or its agent hasn't checked in yet. Wait a minute and try again. If it still fails after five minutes, rebuild the instance (see [Rebuild the instance](#rebuild-the-instance)).
