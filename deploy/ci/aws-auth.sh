#!/usr/bin/env bash
# CI → AWS via IAM Roles Anywhere (no static keys). Installs aws_signing_helper and the
# AWS CLI (pinned, sha256-checked), writes the client cert from repo secrets
# AWS_RA_CERT / AWS_RA_CHAIN / AWS_RA_KEY to a private temp dir inside the job
# container, and points the default AWS profile at credential_process.
# Infra (trust anchor, profile, role fps-ci): homelab-iac terraform/aws/rolesanywhere.tf.
set -euo pipefail

HELPER_URL=https://rolesanywhere.amazonaws.com/releases/1.8.6/X86_64/Linux/Amzn2023/aws_signing_helper
HELPER_SHA=3553fdc515e5682541a9ebdd37031ec7f461169aa13ccbb6fbd5b7259644113d
CLI_URL=https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.36.41.zip
CLI_SHA=659c1fe734a9534736fa452bb1b557dd4cccadea5823f45a74c0f09408a93d22

TRUST_ANCHOR=arn:aws:rolesanywhere:us-west-2:677584780834:trust-anchor/461dc7e6-b31c-4eb8-8667-2569acbb9ea0
PROFILE=arn:aws:rolesanywhere:us-west-2:677584780834:profile/ec89adc7-0ae2-43dc-8321-67b24b48e17e
ROLE=arn:aws:iam::677584780834:role/fps-ci

: "${AWS_RA_CERT:?}" "${AWS_RA_CHAIN:?}" "${AWS_RA_KEY:?}"

tmp="$(mktemp -d)"
curl -fsSL -o "$tmp/helper" "$HELPER_URL"
echo "$HELPER_SHA  $tmp/helper" | sha256sum -c --quiet -
install -m 0755 "$tmp/helper" /usr/local/bin/aws_signing_helper

if ! command -v aws >/dev/null; then
  curl -fsSL -o "$tmp/awscli.zip" "$CLI_URL"
  echo "$CLI_SHA  $tmp/awscli.zip" | sha256sum -c --quiet -
  unzip -q "$tmp/awscli.zip" -d "$tmp"
  "$tmp/aws/install" >/dev/null
fi
rm -rf "$tmp"

ra="$(mktemp -d)"; chmod 700 "$ra"
(umask 077
  printf '%s\n' "$AWS_RA_CERT" >"$ra/cert.pem"
  printf '%s\n' "$AWS_RA_CHAIN" >"$ra/chain.pem"
  printf '%s\n' "$AWS_RA_KEY" >"$ra/key.pem")

mkdir -p "$HOME/.aws"
cat >"$HOME/.aws/config" <<CFG
[default]
region = us-west-2
credential_process = aws_signing_helper credential-process --certificate $ra/cert.pem --intermediates $ra/chain.pem --private-key $ra/key.pem --trust-anchor-arn $TRUST_ANCHOR --profile-arn $PROFILE --role-arn $ROLE
CFG

aws sts get-caller-identity --query Arn --output text
