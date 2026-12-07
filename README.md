# AWS EKS Production GitOps Platform

Production-grade Kubernetes cluster management architecture combining **Terraform IaC**, **AWS EKS**, and **ArgoCD GitOps** with cost optimization and zero-trust security built-in.

---

## 🏛️ Architecture Overview

```mermaid
flowchart TD
    subgraph AWS_Cloud ["AWS Cloud (us-east-1)"]
        subgraph VPC ["VPC (10.100.0.0/16)"]
            subgraph Public_Subnets ["Public Subnets"]
                NAT[Single NAT Gateway]
                ALB[AWS Application Load Balancer]
            end
            subgraph Private_Subnets ["Private Subnets"]
                subgraph EKS_CP ["EKS Managed Control Plane (v1.31)"]
                    API[Kube API Server]
                    KMS[KMS Envelope Encryption]
                end
                subgraph Node_Group ["Spot Managed Node Group"]
                    Node1[Worker Node 1 (t3.large SPOT)]
                    Node2[Worker Node 2 (t3a.large SPOT)]
                end
            end
        end
    end

    subgraph GitOps_Flow ["GitOps Delivery Engine (ArgoCD)"]
        GitRepo["Git Repository (aws-eks-gitops)"] --> RootApp["Root Application (App-of-Apps)"]
        RootApp --> CoreApp["Cluster Core (Governance & Security)"]
        RootApp --> PlatformApp["Cluster Platform (Addons & Ingress)"]
        RootApp --> WorkloadApp["Workloads (Base + Overlays)"]
    end

    subgraph K8s_Cluster ["Kubernetes Cluster State"]
        CoreApp --> Namespaces["Namespaces & RBAC"]
        CoreApp --> Policies["Network Policies & Quotas"]
        PlatformApp --> MetricsServer["Metrics Server (HPA)"]
        PlatformApp --> LBC["AWS LB Controller"]
        PlatformApp --> CertManager["Cert-Manager (Let's Encrypt)"]
        WorkloadApp --> Apps["Application Pods (Dev/Stage/Prod)"]
    end

    ALB --> Apps
    Node1 --- Apps
    Node2 --- Apps
```

---

## 📂 Repository Structure

```text
aws-eks-gitops/
├── .github/
│   └── workflows/
│       ├── terraform-ci.yaml         # Terraform fmt, init, and validation pipeline
│       └── k8s-validate.yaml         # Kustomize builds & Kubernetes schema validation
│
├── terraform/                        # Infrastructure as Code (AWS & EKS)
│   ├── main.tf                       # VPC, EKS Cluster, Node Groups, IAM, KMS
│   ├── variables.tf                  # Tunable inputs with cost-optimized defaults
│   ├── outputs.tf                    # Cluster endpoints, OIDC ARN, kubeconfig command
│   ├── provider.tf                   # AWS & TLS provider definitions
│   └── terraform.tfvars.example      # Example environment inputs
│
├── gitops/                           # Kubernetes GitOps Management Layer
│   ├── bootstrap/                    # GitOps Engine Bootstrap
│   │   ├── argocd/                   # ArgoCD installation manifests
│   │   │   ├── namespace.yaml
│   │   │   └── kustomization.yaml
│   │   ├── apps/                     # Child applications (App-of-Apps pattern)
│   │   │   ├── core-app.yaml         # Syncs gitops/core/
│   │   │   ├── platform-app.yaml     # Syncs gitops/platform/
│   │   │   ├── workloads-app.yaml    # Syncs gitops/apps/overlays/production
│   │   │   └── kustomization.yaml
│   │   └── root-app.yaml             # Master ArgoCD Root Application
│   │
│   ├── core/                         # Governance, Security & Multi-Tenancy
│   │   ├── namespaces/               # Baseline/Restricted Pod Security Standard namespaces
│   │   ├── rbac/                     # Developer view roles & bindings
│   │   ├── network-policies/         # Zero-trust default-deny ingress policies
│   │   ├── resource-quotas/          # CPU/Memory limits and quotas
│   │   └── kustomization.yaml
│   │
│   ├── platform/                     # Cluster-Wide Platform Services
│   │   ├── metrics-server/           # Metric collection for Horizontal Pod Autoscaling
│   │   ├── aws-load-balancer-controller/ # ServiceAccount configured for AWS LBC IRSA
│   │   ├── cert-manager/             # Let's Encrypt ClusterIssuers (staging & prod)
│   │   └── kustomization.yaml
│   │
│   └── apps/                         # Workloads & Microservices
│       ├── base/                     # Reusable base Kubernetes manifests (Kustomize)
│       │   ├── deployment.yaml       # Non-root container, anti-affinity, probes
│       │   ├── service.yaml          # ClusterIP service
│       │   ├── hpa.yaml              # HorizontalPodAutoscaler (CPU & Memory)
│       │   ├── ingress.yaml          # AWS ALB Ingress configuration
│       │   └── kustomization.yaml
│       └── overlays/                 # Environment-specific overlays
│           ├── dev/                  # Single replica, minimal resources
│           ├── staging/              # 2 replicas, staging configurations
│           └── production/           # Multi-replica, PDB, production limits
│
├── src/                              # Sample Microservice Application
│   ├── main.go                       # Production Go HTTP microservice with health checks
│   └── Dockerfile                    # Distroless, multi-stage non-root container image
│
└── README.md                         # Runbook and architecture documentation
```

---

## 🚀 Getting Started

### 1. Provision Infrastructure with Terraform

```bash
cd terraform

# Create your variable overrides
cp terraform.tfvars.example terraform.tfvars

# Review and apply
terraform init
terraform plan
terraform apply
```

### 2. Connect to the EKS Cluster

Once Terraform completes, retrieve your cluster credentials:

```bash
aws eks update-kubeconfig --region us-east-1 --name prod-eks-core

# Verify cluster connectivity
kubectl get nodes
```

### 3. Bootstrap GitOps (ArgoCD)

Install ArgoCD into the cluster:

```bash
kubectl apply -k gitops/bootstrap/argocd/
```

Wait for the ArgoCD server to be ready:

```bash
kubectl wait --for=condition=available --timeout=300s deployment/argocd-server -n argocd
```

Retrieve the initial admin password:

```bash
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d && echo
```

### 4. Deploy the Master App-of-Apps

Deploy the root application to begin continuous delivery of core governance, platform services, and application workloads:

```bash
kubectl apply -f gitops/bootstrap/root-app.yaml
```

ArgoCD will automatically detect the repository state and reconcile:
- **Core**: `apps`, `ingress-system`, `monitoring` namespaces, default-deny network policies, resource quotas, and RBAC.
- **Platform**: Metrics Server (enables HPA), AWS Load Balancer Controller service accounts, and Cert-Manager issuers.
- **Workloads**: Demo application deployed into the `apps` namespace with auto-scaling and health checks.

---

## 💰 Cost Optimization Highlights

| Component | Default AWS Setup | This Cost-Optimized Setup |
|---|---|---|
| **EC2 Compute** | 9 x `m6i.xlarge` On-Demand (~$1,260/mo) | 2 x `t3.large` SPOT (~$35/mo) |
| **NAT Gateways** | 3 x NAT Gateways (~$98.55/mo) | 1 x Shared NAT Gateway (~$32.85/mo) |
| **EBS Storage** | 9 x 100 GB gp3 (~$72/mo) | 2 x 20 GB gp3 (~$3.20/mo) |
| **CloudWatch Logs** | All log types + 90d retention (~$25/mo) | Disabled for non-prod (~$0/mo) |
| **Total Estimated Spend** | **~$1,500+ / month** | **~$110 – $140 / month (90%+ savings)** |

---

## 🛡️ Security Best Practices Enforced

1. **Least Privilege Pod Security**: All application containers run as non-root (`runAsNonRoot: true`, `readOnlyRootFilesystem: true`, dropping all Linux capabilities).
2. **Network Isolation**: Default-deny ingress network policies applied to application namespaces.
3. **IMDSv2 Enforced**: EC2 worker nodes strictly require IMDSv2 with token hops restricted to 1 (mitigating SSRF credential exfiltration).
4. **Secrets Encryption**: EKS control plane envelope encryption with AWS KMS customer-managed keys.
5. **Private Subnet Isolation**: Worker nodes and control plane communication stay confined within private VPC subnets.

