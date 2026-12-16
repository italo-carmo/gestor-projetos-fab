import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateCpcaEmailTemplateDto {
  @IsString()
  @MaxLength(160)
  name!: string;

  @IsString()
  @MaxLength(220)
  subject!: string;

  @IsString()
  @MaxLength(1_000_000)
  bodyHtml!: string;
}

export class UpdateCpcaEmailTemplateDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(220)
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1_000_000)
  bodyHtml?: string;
}

export class SendCpcaEmailDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{32}$/)
  dispatchId?: string;

  @IsString()
  templateId!: string;

  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recipientOmIds?: string[];
}
