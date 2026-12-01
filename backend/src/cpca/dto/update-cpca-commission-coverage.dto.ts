import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateCpcaCommissionCoverageDto {
  @IsString()
  localityId!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  managedLocalityIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  coverageRevision?: string;
}
