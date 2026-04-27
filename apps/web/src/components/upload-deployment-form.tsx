import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { createDeployment, uploadFile } from "#/api/deployments";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "#/components/ui/field";

const gitFormSchema = z.object({
  ref: z.string().min(1, "Branch or ref is required."),
  url: z.string().url("Enter a valid Git repository URL."),
});

type GitFormValues = z.infer<typeof gitFormSchema>;

export const UploadDeploymentForm = () => {
  const [uploadedFileId, setUploadedFileId] = useState<string | null>(null);

  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const gitForm = useForm<GitFormValues>({
    defaultValues: {
      ref: "main",
      url: "",
    },
    resolver: zodResolver(gitFormSchema),
  });

  const uploadMutation = useMutation({
    mutationFn: uploadFile,
  });

  const createMutation = useMutation({
    mutationFn: createDeployment,
    onError: () => {
      toast.error("Failed to create deployment");
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["deployments"] });
      toast.success("Deployment created", {
        description: `Pipeline started for deployment ${data.deployment.id}`,
      });
      gitForm.reset({ ref: "main", url: "" });
      setUploadedFileId(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    },
  });

  const isPending = createMutation.isPending || uploadMutation.isPending;

  const onSubmitUpload = () => {
    if (!uploadedFileId) {
      toast.error("Upload a file first");
      return;
    }

    createMutation.mutate({
      fileId: uploadedFileId,
      type: "upload",
    });
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    try {
      const result = await uploadMutation.mutateAsync(file);
      setUploadedFileId(result.upload.id);
      toast.success("File uploaded");
    } catch {
      toast.error("Upload failed");
    }
  };

  return (
    <div className="space-y-4">
      <FieldGroup>
        <Field data-invalid={uploadMutation.isError}>
          <FieldLabel htmlFor="deploy-file">Project Archive</FieldLabel>
          <Input
            accept=".zip,.tar,.tar.gz,.tgz"
            disabled={isPending}
            id="deploy-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                handleFileChange(file);
              }
            }}
            ref={fileInputRef}
            type="file"
          />
          <FieldDescription>Upload a .zip or .tar.gz archive of your project.</FieldDescription>
          {uploadMutation.isError && <FieldError>Upload failed. Please try again.</FieldError>}
        </Field>

        {uploadedFileId && (
          <Field orientation="horizontal">
            <FieldDescription>File uploaded successfully. Ready to deploy.</FieldDescription>
          </Field>
        )}
      </FieldGroup>

      <Button disabled={isPending || !uploadedFileId} onClick={onSubmitUpload} type="button">
        {createMutation.isPending ? "Deploying..." : "Deploy"}
      </Button>
    </div>
  );
};
