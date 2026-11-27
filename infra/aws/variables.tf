variable "aws_region" {
  description = "AWS region for the Jobflow server"
  type        = string
}

variable "ssh_key_name" {
  description = "Name of an existing EC2 key pair in the selected region"
  type        = string
}

variable "ssh_cidr" {
  description = "Operator's public IP address with /32 mask; never 0.0.0.0/0"
  type        = string
  validation {
    condition     = can(cidrhost(var.ssh_cidr, 0)) && endswith(var.ssh_cidr, "/32")
    error_message = "Use a single IPv4 address with /32 mask for SSH."
  }
}

variable "instance_type" {
  description = "EC2 instance size; check current regional pricing before applying"
  type        = string
  default     = "t3.small"
}
