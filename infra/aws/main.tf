terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0, < 7.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

data "aws_ssm_parameter" "ubuntu_ami" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id"
}

resource "aws_vpc" "jobflow" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = "jobflow" }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.jobflow.id
  cidr_block              = "10.42.1.0/24"
  map_public_ip_on_launch = true
  tags                    = { Name = "jobflow-public" }
}

resource "aws_internet_gateway" "jobflow" {
  vpc_id = aws_vpc.jobflow.id
  tags   = { Name = "jobflow" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.jobflow.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.jobflow.id
  }
  tags = { Name = "jobflow-public" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "web" {
  name        = "jobflow-web"
  description = "HTTPS and restricted SSH for Jobflow"
  vpc_id      = aws_vpc.jobflow.id

  ingress {
    description = "HTTP for TLS certificate issuance and redirect"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "SSH from operator address only"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_cidr]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = { Name = "jobflow-web" }
}

resource "aws_instance" "jobflow" {
  ami                    = data.aws_ssm_parameter.ubuntu_ami.value
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.web.id]
  key_name               = var.ssh_key_name
  metadata_options {
    http_tokens = "required"
  }
  root_block_device {
    volume_size = 30
    volume_type = "gp3"
    encrypted   = true
  }
  tags = { Name = "jobflow" }
}

resource "aws_eip" "jobflow" {
  domain   = "vpc"
  instance = aws_instance.jobflow.id
  tags     = { Name = "jobflow" }
}

output "public_ip" {
  value = aws_eip.jobflow.public_ip
}
